// Нагрузка на сервер дуэлей: сколько людей одновременно играют без задержек. Всё на своём компьютере — тот же
// worker.js в wrangler dev (как npm run test:server), поддельный Firebase; в Cloudflare и Firebase ничего не уходит.
//
// Ступени: на каждой — столько-то игроков сразу, по двое в дуэли (MIX=4 — часть дуэлей на четверых), каждый отвечает на
// Q вопросов, думая THINK_MS ± половина. Меряем, через сколько миллисекунд сервер подтвердил ответ (сообщение → «ok»),
// и сколько процессорного времени ушло у сервера. Последняя ступень BLAST — ответы без пауз: предельная скорость арены.
//
// Заодно считаем то, что Cloudflare ограничивает в сутки (test/load-arena.js): вызовы арены и записанные строки SQLite
// на одну дуэль — отсюда, сколько дуэлей в день выдержит бесплатный тариф.
//
// Запуск: npm run test:load        LEVELS=100,200,400 THINK_MS=3000 Q=10 BLAST=200 — свои ступени
import WebSocket from 'ws';
import { execFileSync } from 'node:child_process';
import { startStand, token, addUser, keyFor, solve, wrong } from './harness.mjs';

const FILE = '3/topka.json';
const LEVELS = (process.env.LEVELS || '100,200,400,800,1200').split(',').map(Number).filter(Boolean);
const THINK = +(process.env.THINK_MS ?? 3000);
const Q = +(process.env.Q || 10);
const BLAST = +(process.env.BLAST ?? 200);
const MIX = +(process.env.MIX || 2); // игроков в дуэли
const stand = await startStand({ port: 8800, dbPort: 8801, sitePort: 8802, script: 'test/load-arena.js', vars: { COUNTDOWN_MS: '500', INVITE_TTL_MS: '120000', PER_Q_MS: '600000' } });
const { BASE, WS, ORIGIN } = stand;
const pool = await keyFor(FILE);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => performance.now();
// процессор сервера: workerd — один процесс, арена в нём однопоточная
const wpid = () => { try { return execFileSync('pgrep', ['-n', 'workerd']).toString().trim(); } catch (e) { return ''; } };
const cpuSec = pid => {
  try {
    const t = execFileSync('ps', ['-o', 'time=', '-p', pid]).toString().trim(); // [[дд-]чч:]мм:сс.сс
    return t.split(/[-:]/).map(Number).reverse().reduce((s, v, i) => s + v * [1, 60, 3600, 86400][i], 0);
  } catch (e) { return NaN; }
};
const PID = wpid();

class Player {
  constructor(uid) { this.uid = uid; this.inbox = []; this.waiters = []; this.n = 0; this.pend = new Map(); }
  async connect() {
    const r = await fetch(BASE + '/duel/ticket', { method: 'POST', headers: { Authorization: 'Bearer ' + token(this.uid), Origin: ORIGIN } });
    const b = await r.json();
    if (r.status !== 200) throw new Error('пропуск ' + r.status + ' ' + JSON.stringify(b));
    this.ws = new WebSocket(WS + '/duel/ws?ticket=' + b.ticket, { origin: ORIGIN });
    this.ws.on('message', d => this.got(JSON.parse(String(d))));
    await new Promise((ok, bad) => { this.ws.once('open', ok); this.ws.once('error', bad); });
    await this.next('hello');
    return this;
  }
  got(m) {
    if (m.rid !== undefined && this.pend.has(m.rid)) { const p = this.pend.get(m.rid); this.pend.delete(m.rid); clearTimeout(p.t); p.ok(m); return; }
    const w = this.waiters.find(x => x.fn(m));
    if (w) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.t); w.ok(m); return; }
    this.inbox.push(m);
    if (this.inbox.length > 60) this.inbox.shift();
  }
  next(t, pred = () => true, ms = 60000) {
    const fn = m => m.t === t && pred(m);
    const i = this.inbox.findIndex(fn);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise((ok, bad) => { const w = { fn, ok, t: setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); bad(new Error('не дождался ' + t)); }, ms) }; this.waiters.push(w); });
  }
  // запрос → { m: ответ, ms: сколько ждали }
  req(m, ms = 60000) {
    const rid = 'r' + (++this.n), t0 = now();
    this.ws.send(JSON.stringify({ ...m, rid }));
    return new Promise((ok, bad) => this.pend.set(rid, { ok: x => ok({ m: x, ms: now() - t0 }), t: setTimeout(() => { this.pend.delete(rid); bad(new Error('нет ответа на ' + m.t)); }, ms) }));
  }
  close() { try { this.ws.close(); } catch (e) { /* */ } }
}
// счётчики арены (только в test/load-arena.js)
let watcher = null;
async function stats() {
  if (!watcher) watcher = await new Player(addUser('ld-watch', 'Наблюдатель')).connect();
  watcher.ws.send('{"t":"__stats"}');
  return watcher.next('__stats', () => true, 10000);
}
async function inBatches(list, size, fn) { const out = []; for (let i = 0; i < list.length; i += size) out.push(...await Promise.all(list.slice(i, i + size).map(fn))); return out; }
const q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const f = x => (Number.isFinite(x) ? Math.round(x) : '—');

let seq = 0;
async function level(n, think, label) {
  const uids = Array.from({ length: n }, (_, i) => addUser('ld' + (++seq) + '-' + i, 'Нагрузка ' + seq + ' ' + i));
  const s0 = await stats();
  const t0 = now();
  const ps = await inBatches(uids, 50, u => new Player(u).connect());
  const tConn = now() - t0;
  const groups = [];
  for (let i = 0; i + MIX <= ps.length; i += MIX) groups.push(ps.slice(i, i + MIX));
  const rtt = [], errs = {}; let sent = 0;
  const bump = c => { errs[c] = (errs[c] || 0) + 1; };
  const c0 = cpuSec(PID), w0 = now();
  let playFrom = Infinity, playTo = 0;
  await Promise.all(groups.map(async (g, gi) => {
    try {
      await sleep(Math.random() * 3000); // люди начинают не в одну миллисекунду
      const [h, ...rest] = g;
      for (const x of rest) {
        const r = await h.req({ t: 'invite', to: x.uid }); sent++;
        if (r.m.t !== 'ok') return bump('invite:' + r.m.code);
        const inv = (await x.next('invite-in')).inv;
        const a = await x.req({ t: 'reply', id: inv.id, ok: true }); sent++;
        if (a.m.t !== 'ok') return bump('reply:' + a.m.code);
      }
      const d = (await h.next('duel', m => m.duel.status === 'setup' && m.duel.ids.length === g.length)).duel;
      let r = await h.req({ t: 'setup', id: d.id, file: FILE, n: Q }); sent++;
      if (r.m.t !== 'ok') return bump('setup:' + r.m.code);
      const qs = g.map(x => x.next('qs'));
      r = await h.req({ t: 'start', id: d.id }); sent++;
      if (r.m.t !== 'ok') return bump('start:' + r.m.code);
      const got = await Promise.all(qs);
      await sleep(600);
      playFrom = Math.min(playFrom, now());
      await Promise.all(g.map(async (x, k) => {
        const list = got[k].qs;
        for (let i = 0; i < list.length; i++) {
          if (think) await sleep(think * (0.5 + Math.random()));
          const a = Math.random() < 0.7 ? solve(pool, list[i]) : wrong(list[i]);
          const res = await x.req({ t: 'answer', id: d.id, i, a }); sent++;
          if (res.m.t !== 'ok') bump('answer:' + res.m.code); else rtt.push(res.ms);
        }
      }));
      playTo = Math.max(playTo, now());
    } catch (e) { bump(String(e.message || e).slice(0, 40)); }
  }));
  const wall = (now() - w0) / 1000, cpu = cpuSec(PID) - c0;
  const play = (playTo - playFrom) / 1000;
  for (const p of ps) p.close();
  await sleep(1500);
  const s1 = await stats(), done = groups.length - Object.values(errs).reduce((a, b) => a + b, 0);
  const per = k => +((s1[k] - s0[k]) / Math.max(1, done)).toFixed(1);
  // в сутки Cloudflare считает вызовы объекта (входящие сообщения WebSocket — 20 за один) и записанные строки
  const doReq = per('ticket') + per('fetch') + per('alarms') + per('msgs') / 20;
  const row = {
    label, players: n, duels: groups.length, conn_s: +(tConn / 1000).toFixed(1),
    answers: rtt.length, per_s: +(rtt.length / play).toFixed(1),
    p50: f(q(rtt, 0.5)), p95: f(q(rtt, 0.95)), p99: f(q(rtt, 0.99)), max: f(q(rtt, 1)),
    cpu: Number.isFinite(cpu) ? Math.round(100 * cpu / wall) + '%' : '—', errors: Object.keys(errs).length ? errs : 0,
    perDuel: { msgs: per('msgs'), alarms: per('alarms'), doRequests: +doReq.toFixed(1), workerRequests: 2 * MIX, rowsWritten: per('rowsWritten'), rowsRead: per('rowsRead') }
  };
  console.log(JSON.stringify(row));
  return row;
}

console.log(`Нагрузка на арену (${BASE}): дуэли по ${MIX}, по ${Q} вопросов, думают ${THINK} мс ± половина; процесс сервера ${PID || '?'}`);
const rows = [];
try {
  for (const n of LEVELS) rows.push(await level(n, THINK, 'игроков ' + n));
  if (BLAST) rows.push(await level(BLAST, 0, 'без пауз ' + BLAST));
} finally {
  if (watcher) watcher.close();
  await stand.stop();
}
console.log('\nигроков | дуэлей | ответов/с | задержка ответа, мс: медиана / 95% / 99% / макс | процессор сервера | ошибки');
for (const r of rows) console.log(`${r.label.padEnd(14)} | ${String(r.duels).padStart(5)} | ${String(r.per_s).padStart(8)} | ${r.p50} / ${r.p95} / ${r.p99} / ${r.max} | ${r.cpu} | ${r.errors ? JSON.stringify(r.errors) : 'нет'}`);
const pd = rows.find(r => !r.label.startsWith('без')) || rows[0];
if (pd) {
  const x = pd.perDuel;
  console.log(`\nОдна дуэль (${MIX} ${MIX < 5 ? 'игрока' : 'игроков'}, ${Q} вопросов): сообщений ${x.msgs}, вызовов арены ${x.doRequests} (сообщения — 20 за один), запросов к Worker ${x.workerRequests}, строк записано ${x.rowsWritten}, прочитано ${x.rowsRead}`);
  console.log(`Бесплатный тариф в сутки: 100 000 вызовов арены → ~${Math.floor(100000 / x.doRequests)} дуэлей; 100 000 записанных строк → ~${Math.floor(100000 / x.rowsWritten)} дуэлей; 100 000 запросов к Worker → ~${Math.floor(100000 / x.workerRequests)} дуэлей`);
}
process.exit(0);
