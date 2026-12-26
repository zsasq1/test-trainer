// Плашка «Установите тренажёр» и анимация «Как установить», в настоящем WebKit.
// iPhone, iPad, Android и Mac без своего окна установки: телефон на экране сам проходит все нажатия, шаги рядом подсвечиваются
// (вкладки iOS 18 / 26 / 27, нужная выбрана сама). Chrome и Edge: окно установки самого браузера (beforeinstallprompt).
// Плашка не появляется в установленном приложении, поверх подсказок новичку, в меню; «Не сейчас» — вернётся через 3 дня.
// Запуск (сначала python3 собрать.py): NODE_PATH=<playwright-core> npm run test:install
// Сценарии идут параллельно (~полминуты). Только часть: ONLY='iOS 27|Mac' npm run test:install; снимки: SHOTS=<папка>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './gh-mock.mjs';
import { WEBKIT } from './webkit.mjs';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = process.env.SHOTS || '', ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n + '.png') }); };
// Safari 26+ пишет в адресной строке браузера замороженный номер системы (18_7) — настоящий только в Version/
const safari = (ver, os = '18_7') => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${ver} Mobile/15E148 Safari/604.1`;
const UA = {
  iphone: safari('18.5', '18_5'),
  iphone26: safari('26.1'),
  iphone27: safari('27.0'),
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1',
  telegram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', // iPad представляется так же
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
};
const phone = (width, height) => ({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const PHONE = phone(390, 844), LOW = phone(390, 700), SMALL = phone(320, 568), TABLET = phone(820, 1180);
const DESK = { viewport: { width: 1280, height: 820 } };
const OLD = { lang: 'ru', fac: 'lech', setId: 'bundle.3/topka', course: 3, tour: { intro: 1, main: 1 }, checks: 3, starred: {} }; // заходил раньше
const WAIT = 5000 + 1500; // плашка ждёт 5 секунд спокойного экрана
const DAY = 864e5;

const srv = await serveStatic(ROOT, 8875);
const browser = await pw.webkit.launch(fs.existsSync(WEBKIT) ? { executablePath: WEBKIT } : {});
// pre — что подложить до загрузки страницы: { standalone, telegram, android, ipad }
async function visit(t, opt, ua, stored, pre = {}) {
  const ctx = await browser.newContext({ ...opt, userAgent: ua });
  t.ctxs.push(ctx);
  await ctx.route(u => !u.href.startsWith(srv.url), r => r.fulfill({ status: 404, body: '' }));
  await ctx.addInitScript(([st, pre]) => {
    window.__at = {}; // когда появились вопрос и плашка
    new MutationObserver(() => { for (const [n, q] of [['q', '#content .q'], ['inst', '.inst']]) if (!window.__at[n] && document.querySelector(q)) window.__at[n] = performance.now(); }).observe(document, { childList: true, subtree: true });
    window.__trMiss = new Set();
    if (st && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('TestTrainer.web.v1', st); }
    if (pre.standalone) Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
    if (pre.telegram) window.TelegramWebviewProxy = { postEvent() {} };
    if (pre.android) Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux armv8l' });
    if (pre.ipad) Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
  }, [stored ? JSON.stringify(stored) : null, pre]);
  const p = await ctx.newPage();
  p.on('pageerror', e => t.errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) t.errors.push('console: ' + m.text()); });
  await p.goto(srv.url + 'index.html');
  await p.waitForSelector('#content .q', { timeout: 15000 }).catch(() => {});
  return p;
}
const card = p => p.$('.inst.show');
const store = p => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('TestTrainer.install')) || {}; } catch (e) { return {}; } });
// Chrome предлагает установку событием beforeinstallprompt: подменяем его, как это сделал бы браузер
const offer = (p, outcome = 'accepted') => p.evaluate(o => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
  e.userChoice = Promise.resolve({ outcome: o });
  window.dispatchEvent(e);
}, outcome);

/* ---------- окно «Как установить» ---------- */
// на компьютере меню открыто всегда; настройки остаются раскрытыми, если их уже открывали
const settings = async p => {
  if (await p.isVisible('#menuBtn')) { await p.click('#menuBtn'); await p.waitForTimeout(400); }
  if (!(await p.isVisible('[data-act="m-install"]'))) { await p.click('[data-act="m-settings"]'); await p.waitForTimeout(300); }
};
// остановить анимацию на шаге i и дождаться, пока картинка уляжется: {x, y — центр цели q в долях картинки, …края в px}
async function still(p, i, q) {
  await p.click(`.how-step[data-i="${i}"]`); await p.click('.how-pp');
  // ждём, пока на картинке всё доедет, а не «650 мс»: на занятом компьютере переходы длятся дольше
  await p.evaluate(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(r)), stage = document.querySelector('.how-stage');
    for (let calm = 0; calm < 3;) {
      const run = stage.getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a.effect.getComputedTiming().endTime !== Infinity);
      calm = run.length ? 0 : calm + 1;
      await Promise.all(run.map(a => a.finished.catch(() => {}))); await frame();
    }
  });
  return p.evaluate(q => { const e = document.querySelector('.ip ' + q).getBoundingClientRect(), s = document.querySelector('.how-stage').getBoundingClientRect(); return { x: (e.left + e.width / 2 - s.left) / s.width, y: (e.top + e.height / 2 - s.top) / s.height, top: e.top - s.top, bottom: s.bottom - e.bottom, in: e.top >= s.top && e.bottom <= s.bottom && e.left >= s.left && e.right <= s.right }; }, q);
}
// ☰ → Настройки → «Установка»: не ждать плашку 5 секунд
async function openHow(p) {
  await settings(p);
  await p.click('[data-act="m-install"]');
  await p.waitForSelector('.sheet.how .how-stage', { timeout: 5000 });
  await record(p);
}
const steps = p => p.$$eval('.sheet.how .inst-steps li', ls => ls.map(l => ({ t: l.textContent.trim(), icon: !!l.querySelector('.inst-k svg'), did: !!l.querySelector('.how-step.did'), n: l.querySelector('.inst-n').textContent.trim() })));
const tab = p => p.$$eval('.how-tab', ts => ({ all: ts.map(t => t.textContent), on: ts.filter(t => t.classList.contains('on') && t.getAttribute('aria-pressed') === 'true').map(t => +t.dataset.v) }));
const say = ss => '     ' + ss.map(s => s.t.slice(0, 48)).join(' | ');
// Записывает всё, что делает анимация: сцены (классы .ip), подсвеченный шаг, куда попало кольцо при каждом нажатии
const record = p => p.evaluate(() => {
  const FLAGS = ['win', 'pg', 'mn', 'sh', 'fl', 'fm', 'dn', 'ap'], sheet = document.querySelector('.sheet.how');
  const R = window.__film = { scenes: [], hits: [], ring: new Set() };
  let node = null, last = null;
  const look = () => {
    const ip = sheet.querySelector('.ip'); if (!ip) return;
    if (ip === node && ip.className === last) return;
    node = ip; last = ip.className;
    const cur = [...sheet.querySelectorAll('.how-step[aria-current="step"]')], win = ip.querySelector('.ip-win');
    R.scenes.push({ k: ip.className.split(/\s+/).filter(c => FLAGS.includes(c)).join(' '), step: cur.length === 1 && cur[0].classList.contains('on') && sheet.querySelectorAll('.how-step.on').length === 1 ? +cur[0].dataset.i : 'подсвечено ' + cur.length, tr: win ? getComputedStyle(win).transform : '' });
  };
  look();
  new MutationObserver(ms => {
    look();
    for (const m of ms) {
      const el = m.target, was = (m.oldValue || '').split(/\s+/);
      if (el.classList.contains('ip-tap') && el.classList.contains('go')) { const c = getComputedStyle(el); R.ring.add(c.transitionProperty === 'none' || !parseFloat(c.transitionDuration) ? 'на месте' : 'скользит'); }
      if (!el.classList.contains('hit') || was.includes('hit')) continue;
      const r = el.getBoundingClientRect(), s = sheet.querySelector('.how-stage').getBoundingClientRect(), q = sheet.querySelector('.ip-tap').getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
      R.hits.push({ el: (el.className.replace(/\s*\bhit\b/, '') || el.parentElement.className), on: x > r.left && x < r.right && y > r.top && y < r.bottom, seen: x > s.left && x < s.right && y > s.top && y < s.bottom, off: [Math.round(x - r.left - r.width / 2), Math.round(y - r.top - r.height / 2)] });
    }
  }).observe(sheet, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true, childList: true });
});
const film = p => p.evaluate(() => ({ scenes: window.__film.scenes, hits: window.__film.hits, ring: [...window.__film.ring], host: [...new Set([...document.querySelectorAll('.ip-pill b,.ip-url b,.mc-url')].map(e => e.textContent))].join(' '), text: document.querySelector('.ip').textContent }));
// ждёт, пока анимация дойдёт до сцены с классом c, а потом начнётся сначала
const loop = (p, c = 'ap') => p.waitForFunction(c => { const s = window.__film.scenes, i = s.findIndex(x => x.k.split(' ').includes(c)); return i > 0 && s.slice(i).some(x => !x.k); }, c, { timeout: 45000, polling: 200 });
const NEW = ['', 'win', 'win pg', 'win pg mn', 'win pg sh', 'win pg sh fl', 'win pg sh fl fm', 'pg sh fl fm dn', 'pg sh fl fm dn ap', ''];
const NO_MENU = NEW.filter(k => k !== 'win pg mn');
function checkFilm(t, f, scenes, stepNos, taps) {
  t.ok(f.host === 'Тренажёр' && !/github|127\.0|localhost|https?:/.test(f.text), 'в адресной строке — «Тренажёр», домена нет нигде: ' + f.host);
  const n = scenes.length;
  t.ok(JSON.stringify(f.scenes.slice(0, n).map(s => s.k)) === JSON.stringify(scenes), 'сцены по порядку до открытого приложения и снова сначала' + (JSON.stringify(f.scenes.slice(0, n).map(s => s.k)) === JSON.stringify(scenes) ? '' : ': ' + JSON.stringify(f.scenes.map(s => s.k))));
  const got = f.scenes.slice(0, n).map(s => s.step).join(' ');
  t.ok(got === stepNos, 'в каждой сцене подсвечен ровно один, нужный шаг: ' + got);
  checkHits(t, f, taps);
}
function checkHits(t, f, taps) {
  const bad = f.hits.filter(h => !h.on || !h.seen || Math.hypot(...h.off) > 3); // центр кольца — в центре кнопки
  t.ok(f.hits.length >= taps.length && taps.every((c, i) => f.hits[i].el.split(/\s+/).includes(c)) && !bad.length, 'кольцо каждый раз точно на цели и на виду: ' + (bad.length ? JSON.stringify(bad) : f.hits.map(h => '.' + h.el.split(/\s+/).pop()).join(' ')));
}
// окно: в пределах экрана, без прокрутки вбок, надписи вкладок не обрезаны
async function checkFit(t, p, what) {
  await p.waitForTimeout(100); // окно ещё выезжает снизу: ждём, пока встанет на место
  await p.evaluate(() => { const s = document.querySelector('.sheet.how'); return Promise.all(document.getAnimations().filter(a => a.effect.target.contains(s) && a.effect.getComputedTiming().endTime !== Infinity).map(a => a.finished.catch(() => {}))); });
  const g = await p.evaluate(() => {
    const s = document.querySelector('.sheet.how'), r = s.getBoundingClientRect(), b = document.querySelector('.how-body'), st = document.querySelector('.how-stage').getBoundingClientRect();
    return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight + 1, wide: b.scrollWidth - b.clientWidth, doc: document.documentElement.scrollWidth - innerWidth, down: b.scrollHeight - b.clientHeight, stage: Math.round(st.height), cut: [...document.querySelectorAll('.how-tab,.how-step')].filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent.trim()), close: document.querySelector('.sheet.how [data-s="close"]').getBoundingClientRect().height };
  });
  t.ok(g.in && g.wide <= 0 && g.doc <= 0 && !g.cut.length, `${what}: в экране, вбок не прокручивается` + (g.cut.length ? '; обрезано: ' + g.cut.join(' | ') : '') + ` (картинка ${g.stage} px, вниз ещё ${g.down} px)` + (g.in && g.wide <= 0 && g.doc <= 0 ? '' : ' ' + JSON.stringify(g)));
  return g;
}

/* ---------- сценарии ---------- */
const list = [];
const scenario = (title, run) => { if (!ONLY || ONLY.test(title)) list.push({ title, run }); };

scenario('iPhone, Safari 18: плашка → анимация', async t => {
  const p = await visit(t, PHONE, UA.iphone, OLD);
  await p.waitForSelector('.inst.show', { timeout: WAIT });
  const calm = await p.evaluate(() => Math.round(window.__at.inst - window.__at.q)); // по часам страницы: загрузка компьютера не мешает
  t.ok(calm > 4500, 'сразу не выскакивает — ждёт, пока экран успокоится: ' + calm + ' мс после вопроса');
  await p.waitForTimeout(400); // плашка ещё выезжает
  const c = await p.evaluate(() => {
    const el = document.querySelector('.inst'), r = el.getBoundingClientRect(), bar = document.getElementById('bottombar').getBoundingClientRect();
    return { h: Math.round(r.height), text: el.textContent, above: r.bottom <= bar.top + 1, inside: r.left >= 0 && r.right <= innerWidth, lift: getComputedStyle(document.documentElement).getPropertyValue('--inst-lift') };
  });
  t.ok(/Установите тренажёр/.test(c.text) && /На весь экран и без интернета/.test(c.text) && /Установить/.test(c.text), 'плашка: «Установите тренажёр», «На весь экран и без интернета», кнопка «Установить»');
  t.ok(c.above && c.inside, 'над кнопками внизу, в пределах экрана');
  t.ok(c.h <= 120, 'невысокая: ' + c.h + ' px');
  t.ok(parseInt(c.lift) > 40, 'всплывающие сообщения поднимаются над ней (--inst-lift ' + c.lift.trim() + ')');
  await shot(p, 'install-1-iphone');
  await p.click('.inst [data-inst="go"]');
  await p.waitForSelector('.sheet.how .how-stage');
  await record(p);
  const s = await steps(p), tb = await tab(p);
  t.log(say(s));
  t.ok(tb.on.join() === '18' && tb.all.join('|') === 'iOS 18 и ниже|iOS 26|iOS 27', '«Установить» → окно с анимацией, сама выбрана вкладка «iOS 18 и ниже»');
  t.ok(s.length === 4 && /Откройте тренажёр в Safari/.test(s[0].t) && s[0].did && !s[0].n, '4 шага; первый уже сделан — галочка вместо номера');
  t.ok(/Поделиться/.test(s[1].t) && /внизу экрана/.test(s[1].t) && s[1].icon, 'шаг 2: «Поделиться» внизу экрана, с её значком');
  t.ok(/Прокрутите вниз/.test(s[2].t) && /На экран „Домой“/.test(s[2].t) && s[2].icon && /Добавить/.test(s[3].t), 'шаг 3: прокрутить и «На экран „Домой“», шаг 4: «Добавить»');
  t.ok(!(await card(p)), 'плашка ушла');
  const g = await still(p, 2, '.t-menu');
  t.ok(Math.abs(g.x - .5) < .02 && g.in && g.bottom < 40, 'на картинке «Поделиться» — внизу посередине, как в Safari 18');
  await shot(p, 'install-2-ios18');
  await p.click('.how-step[data-i="1"]'); await record(p);
  await loop(p);
  checkFilm(t, await film(p), NO_MENU, '1 1 2 3 3 4 4 4 1', ['ip-saf', 't-menu', 't-add', 't-ok', 'ip-our']);
  await p.click('.sheet.how [data-s="close"]');
  const st = await store(p);
  t.ok(st.until > Date.now() + 2.5 * DAY && st.until < Date.now() + 3.5 * DAY, 'посмотрел — плашка отдыхает 3 дня');
  await p.reload(); await p.waitForSelector('#content .q'); await p.waitForTimeout(WAIT);
  t.ok(!(await card(p)), 'после перезагрузки не появляется');
  await settings(p);
  const btn = await p.$eval('[data-act="m-install"]', e => { const c = document.createElement('i'); c.style.color = 'var(--go)'; document.body.append(c); const go = getComputedStyle(c).color; c.remove(); const r = e.getBoundingClientRect(); return { t: e.textContent.trim(), green: getComputedStyle(e).backgroundColor === go, first: e === e.parentElement.firstElementChild, h: r.height, wide: r.width > innerWidth * .6 }; });
  t.ok(btn.t === 'Установка' && btn.green && btn.first && btn.h >= 44 && btn.wide, 'в настройках первой стоит зелёная кнопка «Установка»: ' + JSON.stringify(btn));
  await p.click('[data-act="m-install"]');
  await p.waitForSelector('.sheet.how .inst-steps', { timeout: 3000 });
  t.ok(true, '…и открывает ту же анимацию');
});

for (const [v, ua, side] of [[26, UA.iphone26, '…'], [27, UA.iphone27, '≡']]) scenario(`iPhone, Safari ${v}: вся анимация`, async t => {
  const p = await visit(t, LOW, ua, OLD);
  await openHow(p);
  const s = await steps(p), tb = await tab(p);
  t.log(say(s));
  t.ok(tb.on.join() === String(v), `система в строке браузера заморожена на 18_7, а выбрана iOS ${v} — по Version/`);
  t.ok(s.length === 6 && s[0].did && /Нажмите значок/.test(s[1].t) && /внизу экрана/.test(s[1].t) && s[1].icon && /Поделиться/.test(s[2].t) && /Показать больше/.test(s[3].t) && /Добавить на экран „Домой“/.test(s[4].t) && /«Добавить» — готово/.test(s[5].t), `6 шагов: ${side} → «Поделиться» → «Показать больше» → «На экран „Домой“» → «Добавить»`);
  const g = await p.evaluate(() => {
    const m = document.querySelector('.ip .t-menu'), r = m.getBoundingClientRect(), b = document.querySelector('.ip-bar').getBoundingClientRect(), x = (r.left + r.width / 2 - b.left) / b.width;
    return { x, url: !!m.closest('.ip-url'), key: document.querySelectorAll('.how-step')[1].querySelector('svg').innerHTML === m.querySelector('svg').innerHTML };
  });
  t.ok(v === 26 ? g.x > .85 && !g.url : g.x < .35 && g.url, v === 26 ? 'кнопка меню «…» — справа от адреса' : 'кнопка меню — слева в адресной строке');
  t.ok(g.key, 'значок в шаге 2 тот же, что на кнопке');
  await checkFit(t, p, '390×700');
  await loop(p);
  const f = await film(p);
  checkFilm(t, f, NEW, '1 1 2 3 4 5 6 6 6 1', ['ip-saf', 't-menu', 't-share', 't-more', 't-add', 't-ok', 'ip-our']);
  t.ok(f.scenes[1].tr !== 'none' && f.ring.includes('скользит'), 'сайт вырастает из значка (движение есть), палец скользит от кнопки к кнопке');
  await shot(p, 'install-2-ios' + v);
});

scenario('Вкладки, перемотка, пауза, закрытие', async t => {
  const p = await visit(t, PHONE, UA.iphone, OLD);
  await openHow(p);
  const cls = () => p.$eval('.ip', e => e.className), cur = () => p.$$eval('.how-step[aria-current="step"]', s => s.map(x => +x.dataset.i).join());
  await p.click('.how-tab[data-v="27"]');
  t.ok((await tab(p)).on.join() === '27' && (await steps(p)).length === 6 && /\bv27\b/.test(await cls()) && await p.$('.ip-menu').then(Boolean), 'вкладка iOS 27: 6 шагов, другая картинка');
  t.ok(await p.evaluate(() => !document.querySelector('.ip').className.includes('win')) && await cur() === '1', '…и анимация с начала');
  const x27 = (await still(p, 2, '.t-menu')).x;
  await p.click('.how-tab[data-v="26"]');
  t.ok((await tab(p)).on.join() === '26' && x27 < .4 && (await still(p, 2, '.t-menu')).x > .65, 'вкладка iOS 26: кнопка меню справа, а не слева');
  await p.click('.how-tab[data-v="18"]');
  t.ok((await steps(p)).length === 4 && !(await p.$('.ip-menu')), 'вкладка iOS 18: 4 шага, без меню');
  await p.click('.how-tab[data-v="27"]');
  await p.click('.how-step[data-i="4"]');
  t.ok(await cur() === '4' && /\bsh\b/.test(await cls()) && !/\bfl\b/.test(await cls()), 'нажал на шаг 4 — сразу «Поделиться» с «Показать больше»');
  await p.waitForFunction(() => /\bfl\b/.test(document.querySelector('.ip').className), null, { timeout: 5000 });
  t.ok(await cur() === '5', '…и дальше идёт сама: шаг 5');
  await p.click('.how-step[data-i="1"]');
  t.ok(await cur() === '1' && !/\b(win|pg|sh)\b/.test(await cls()), 'нажал на шаг 1 — с начала');
  await p.click('.how-step[data-i="2"]');
  await p.click('.how-stage [data-s="pp"]');
  const was = await cls(), lbl = () => p.$eval('.how-pp', e => e.getAttribute('aria-label'));
  t.ok(await p.$eval('.how-stage', e => e.classList.contains('off')) && await lbl() === 'Продолжить анимацию', 'нажал на картинку — остановилась, видна кнопка «продолжить»');
  await p.waitForTimeout(3200);
  t.ok(await cls() === was && await cur() === '2', 'на паузе стоит на месте');
  await shot(p, 'install-3-pause');
  await p.click('.how-stage [data-s="pp"]');
  t.ok(await lbl() === 'Остановить анимацию' && !(await p.$('.how-stage.off')), 'нажал ещё раз — продолжилась');
  await p.waitForFunction(k => document.querySelector('.ip').className !== k, was, { timeout: 5000 });
  await p.click('.how-stage [data-s="pp"]'); await p.click('.how-step[data-i="3"]');
  t.ok(!(await p.$('.how-stage.off')) && await cur() === '3', 'шаг, нажатый на паузе, снова запускает анимацию');
  const count = () => p.evaluate(() => window.__film.scenes.length);
  await p.click('.sheet.how [data-s="close"]');
  await p.waitForTimeout(400);
  const n = await count();
  t.ok(!(await p.$('.sheet.how')), '× закрывает окно');
  await p.waitForTimeout(3500);
  t.ok(await count() === n && !t.errors.length, 'после закрытия анимация не работает впустую');
  await settings(p);
  await p.click('[data-act="m-install"]'); await p.waitForSelector('.sheet.how .how-stage');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  t.ok(!(await p.$('.sheet.how')), 'Escape тоже закрывает');
});

scenario('Меньше движения (prefers-reduced-motion)', async t => {
  const p = await visit(t, { ...PHONE, reducedMotion: 'reduce' }, UA.iphone27, OLD);
  await openHow(p);
  await p.waitForFunction(() => window.__film.scenes.some(s => /\bsh\b/.test(s.k)), null, { timeout: 20000 });
  const f = await film(p);
  t.ok(JSON.stringify(f.scenes.slice(0, 5).map(s => s.k)) === JSON.stringify(NEW.slice(0, 5)), 'анимация идёт, шаги те же');
  t.ok(f.scenes[1].tr === 'none' && !/transform/.test(await p.$eval('.ip-win', e => getComputedStyle(e).transitionProperty)), 'сцены сменяются проявлением, ничего не летает');
  t.ok(f.ring.join() === 'на месте', 'палец появляется сразу на месте, без движения');
  checkHits(t, f, ['ip-saf', 't-menu', 't-share']);
});

scenario('Маленький экран 320×568', async t => {
  const p = await visit(t, SMALL, UA.iphone, OLD);
  await openHow(p);
  for (const v of [18, 26, 27]) {
    await p.click(`.how-tab[data-v="${v}"]`);
    await checkFit(t, p, 'iOS ' + v);
    // каждую цель надо видеть и на низкой картинке: останавливаемся на каждом шаге и смотрим, где она
    const n = (await steps(p)).length, sel = v === 18 ? { 2: '.t-menu', 4: '.t-ok' } : { 2: '.t-menu', 3: '.t-share', 4: '.ip-sh .t-more', 5: '.ip-full .t-add', 6: '.t-ok' };
    const out = [];
    for (const [i, q] of Object.entries(sel)) {
      const r = await still(p, i, q);
      if (!r.in) out.push(`шаг ${i} ${q}: сверху ${Math.round(r.top)}, снизу ${Math.round(r.bottom)}`);
    }
    t.ok(n === (v === 18 ? 4 : 6) && !out.length, `iOS ${v}: все нажимаемые кнопки целиком на картинке` + (out.length ? ' — ' + out.join('; ') : ''));
    if (v === 26) await shot(p, 'install-4-small');
  }
});

scenario('«Не сейчас» и меню', async t => {
  const n = await visit(t, PHONE, UA.iphone, OLD);
  await n.waitForSelector('.inst.show', { timeout: WAIT });
  await n.click('#menuBtn'); await n.waitForTimeout(500);
  t.ok(!(await card(n)), 'открыл меню — плашка уступила место');
  await n.click('#closeBtn');
  await n.waitForSelector('.inst.show', { timeout: WAIT });
  t.ok(true, 'закрыл меню — вернулась');
  await n.click('.inst [data-inst="x"]'); await n.waitForTimeout(400);
  const s2 = await store(n);
  t.ok(!(await card(n)) && s2.n === 1 && s2.until > Date.now() + 2.5 * DAY, '× «Не сейчас» — скрыта на 3 дня');
  await n.evaluate(() => { const v = JSON.parse(localStorage.getItem('TestTrainer.install')); v.until = Date.now() - 1; localStorage.setItem('TestTrainer.install', JSON.stringify(v)); });
  await n.reload(); await n.waitForSelector('.inst.show', { timeout: WAIT + 3000 });
  await n.click('.inst [data-inst="x"]'); await n.waitForTimeout(300);
  const s3 = await store(n);
  t.ok(s3.n === 2 && s3.until > Date.now() + 6.5 * DAY, 'через 3 дня снова; закрыл второй раз — на неделю');
});

scenario('Уже установлено', async t => {
  const p = await visit(t, PHONE, UA.iphone, OLD, { standalone: true });
  await p.waitForTimeout(WAIT);
  t.ok(!(await card(p)), 'в установленном приложении плашки нет');
  await settings(p);
  t.ok(!(await p.$('[data-act="m-install"]')), 'и в настройках нет кнопки «Установка»');
});

scenario('iPhone: Telegram', async t => {
  const p = await visit(t, PHONE, UA.telegram, OLD, { telegram: true });
  await p.waitForSelector('.inst.show', { timeout: WAIT });
  await p.click('.inst [data-inst="go"]'); await p.waitForSelector('.sheet.how .inst-steps');
  const s = await steps(p);
  t.ok(/Откройте сайт в Safari/.test(s[0].t) && /Открыть в Safari/.test(s[0].t) && !s[0].did && s[0].n === '1', 'сначала «Открыть в Safari» — с номером, без галочки');
  t.ok(s.length === 6 && (await tab(p)).on.join() === '27', 'потом те же шаги; версии в строке нет — показана новая, вкладку можно сменить');
});

scenario('iPhone: Chrome', async t => {
  const p = await visit(t, PHONE, UA.iphoneChrome, OLD);
  await openHow(p);
  const s = await steps(p), tb = await tab(p);
  t.ok(/в браузере/.test(s[0].t) && /в адресной строке/.test(s[1].t) && s[1].icon, '«Поделиться» — в адресной строке');
  t.ok(tb.all.join('|') === 'iOS 18 и ниже|iOS 26 и новее' && tb.on.join() === '18', 'две вкладки, выбрана по системе');
  await p.click('.how-tab[data-v="26"]');
  const g = await still(p, 2, '.t-menu');
  t.ok((await steps(p)).length === 5 && g.in && g.y < .4 && g.x > .6 && !(await p.$('.ip-menu')), 'iOS 26: 5 шагов, адресная строка на картинке вверху, лишнего меню нет');
  await p.click('.how-step[data-i="1"]'); await record(p);
  await loop(p);
  const f = await film(p);
  checkFilm(t, f, NO_MENU, '1 1 2 3 4 5 5 5 1', ['ip-saf', 't-menu', 't-more', 't-add', 't-ok', 'ip-our']);
});

scenario('iPad', async t => {
  const p = await visit(t, TABLET, UA.mac, OLD, { ipad: true });
  await openHow(p);
  const s = await steps(p);
  t.ok(/в Safari/.test(s[0].t) && /вверху справа/.test(s[1].t) && s[1].icon && (await tab(p)).on.join() === '26', 'представляется компьютером, но шаги — iPad: «Поделиться» вверху справа');
  const g = await still(p, 2, '.t-menu');
  t.ok(g.in && g.y < .4 && g.x > .6, 'и на картинке — вверху справа');
  await checkFit(t, p, '820×1180');
  await shot(p, 'install-5-ipad');
});

scenario('Новичок: пока идут подсказки — плашки нет', async t => {
  const nw = await visit(t, PHONE, UA.iphone, null);
  await nw.locator('.sheet .fac-list > *').first().click();
  await nw.locator('.sheet .fac-list > *').first().click();
  await nw.locator('.sheet .yr-opt[data-c="1"]').click();
  await nw.waitForSelector('#menuBtn.coach', { timeout: 6000 });
  await nw.waitForTimeout(WAIT);
  t.ok(!(await card(nw)), 'мигает кнопка меню — плашка не мешает');
});

scenario('Android, Chrome: окно установки самого браузера', async t => {
  const a = await visit(t, PHONE, UA.android, OLD, { android: true });
  await offer(a, 'accepted');
  await a.waitForSelector('.inst.show', { timeout: WAIT });
  t.ok(/На весь экран/.test(await a.$eval('.inst', e => e.textContent)), 'плашка появилась');
  await a.waitForTimeout(400); await shot(a, 'install-6-android-card');
  await a.click('.inst [data-inst="go"]'); await a.waitForTimeout(500);
  t.ok(await a.evaluate(() => window.__prompted) === 1 && !(await a.$('.sheet')), '«Установить» — сразу окно Chrome, без инструкций');
  t.ok((await store(a)).done === true && !(await card(a)), 'установил — плашка больше не нужна');
  await a.reload(); await a.waitForSelector('#content .q'); await offer(a); await a.waitForTimeout(WAIT);
  t.ok(!(await card(a)), 'после перезагрузки её нет');
});
scenario('Android: отказ в окне Chrome', async t => {
  const a2 = await visit(t, PHONE, UA.android, OLD, { android: true });
  await offer(a2, 'dismissed');
  await a2.waitForSelector('.inst.show', { timeout: WAIT });
  await a2.click('.inst [data-inst="go"]'); await a2.waitForTimeout(500);
  const s4 = await store(a2);
  t.ok(!s4.done && s4.n === 1, 'как «Не сейчас»');
});

// Браузер без своего окна установки: та же анимация, своя картинка
for (const [title, name, opt, ua, pre] of [['Android без окна установки: анимация', 'android', LOW, UA.android, { android: true }], ['Mac, Safari: анимация', 'mac', DESK, UA.mac, {}]]) scenario(title, async t => {
  const p = await visit(t, opt, ua, OLD, pre);
  await openHow(p);
  const s = await steps(p);
  t.log(say(s));
  const tabs = await p.$$eval('.how-tab', b => b.map(x => x.textContent + (x.classList.contains('on') ? '*' : '')).join(' '));
  t.ok(s.length === 4 && tabs === (name === 'mac' ? 'iPhone Android Mac*' : ''), '4 шага, вкладки устройств — только на компьютере: ' + (tabs || 'нет'));
  await checkFit(t, p, opt.viewport.width + '×' + opt.viewport.height);
  await loop(p, 'dn');
  const f = await film(p), k = f.scenes.map(x => x.k), end = k.findIndex(x => / ?dn/.test(x));
  t.ok(end > 1 && k[0] === '', 'доходит до значка (класс dn) и начинается сначала: ' + k.slice(0, k.indexOf('', 1) + 1).map(x => x || '·').join(' → '));
  t.ok(f.scenes.every(x => typeof x.step === 'number') && [1, 2, 3, 4].every(i => f.scenes.some(x => x.step === i)), 'подсвечивается по одному шагу, все 4 по очереди');
  checkHits(t, f, []);
  t.ok(f.hits.length >= 3, 'нажатий: ' + f.hits.length);
  await shot(p, 'install-7-' + name);
});

scenario('Компьютер, Chrome', async t => {
  const d = await visit(t, DESK, UA.macChrome, OLD);
  await d.waitForTimeout(WAIT);
  t.ok(!(await card(d)), 'Chrome ещё не предложил установку — плашки нет');
  await offer(d);
  await d.waitForSelector('.inst.show', { timeout: WAIT });
  t.ok(/Своё окно/.test(await d.$eval('.inst', e => e.textContent)), 'предложил — плашка «Своё окно, работает без интернета»');
  await d.waitForTimeout(400); await shot(d, 'install-8-desktop');
  await openHow(d);
  t.ok(await d.$eval('.how-ask', e => e.textContent) === 'Установить на этот компьютер', 'в окне «Установка» — ещё и кнопка «Установить на этот компьютер»');
  await d.waitForTimeout(400); await shot(d, 'install-9-ask');
  await d.click('.how-ask'); await d.waitForTimeout(500);
  t.ok(await d.evaluate(() => window.__prompted) === 1 && !(await d.$('.sheet.how')), '…она открывает окно самого Chrome');
});

scenario('Компьютер: «Установка» в настройках', async t => {
  const d = await visit(t, DESK, UA.macChrome, { ...OLD, lang: 'en' });
  await openHow(d);
  const now = () => d.evaluate(() => ({ tabs: [...document.querySelectorAll('.how-tabs')].map(r => [...r.children].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join(' ')).join(' / '), ip: document.querySelector('.ip').className.split(' ')[1], n: document.querySelectorAll('.how-step').length, did: document.querySelectorAll('.how-step.did').length, ask: !!document.querySelector('.how-ask') }));
  const a = await now();
  t.ok(a.tabs === 'iPhone* Android Mac / iOS 18 or older iOS 26 iOS 27*' && a.ip === 'v27' && a.n === 6 && !a.did && !a.ask, 'есть и там, где браузер сам не ставит; открыт iPhone, первый шаг не отмечен: ' + JSON.stringify(a));
  await d.click('.how-tab[data-v="android"]'); const b = await now();
  t.ok(b.ip === 'and' && b.n === 4 && b.tabs === 'iPhone Android* Mac', 'вкладка Android — своя анимация');
  await d.click('.how-tab[data-v="mac"]'); const m = await now();
  t.ok(m.ip === 'mac' && m.n === 4 && m.tabs === 'iPhone Android Mac*', 'вкладка Mac — своя');
  await d.click('.how-tab[data-v="ios"]'); await d.click('.how-tab[data-v="18"]'); const o = await now();
  t.ok(o.ip === 'v18' && o.n === 4, 'назад на iPhone, iOS 18');
  await checkFit(t, d, '1280×820');
  t.ok(!(await d.evaluate(() => [...window.__trMiss].length)), 'всё переведено' + (await d.evaluate(() => [...window.__trMiss].join(' | '))));
  await shot(d, 'install-10-computer');
});

scenario('По-арабски', async t => {
  const AR = { ...OLD, lang: 'ar' };
  const miss = p => p.evaluate(() => [...window.__trMiss].join(' | '));
  const kinds = { iPhone: [PHONE, UA.iphone], Telegram: [PHONE, UA.telegram, { telegram: true }], Chrome: [PHONE, UA.iphoneChrome], iPad: [TABLET, UA.mac, { ipad: true }], Android: [PHONE, UA.android, { android: true }], Mac: [DESK, UA.mac] };
  await Promise.all(Object.entries(kinds).map(async ([name, [opt, ua, pre]]) => {
    const p = await visit(t, opt, ua, AR, pre);
    await openHow(p);
    const tabs = await p.$$eval('.how-tab', x => x.map(b => b.dataset.v)), cyr = [];
    for (const v of tabs.length ? tabs : ['']) {
      if (v) await p.click(`.how-tab[data-v="${v}"]`);
      cyr.push(...await p.$eval('.sheet.how', e => e.textContent.match(/[А-Яа-яЁё]+/g) || []));
      if (name === 'iPhone') await checkFit(t, p, 'справа налево, вкладка ' + v);
    }
    const m = await miss(p);
    t.ok(!m && !cyr.length, name + ': всё переведено' + (tabs.length ? ', вкладки ' + tabs.join(', ') : '') + (m || cyr.length ? ' — нет: ' + m + ' ' + cyr.join(' ') : ''));
    if (name === 'iPhone') {
      await p.click('.how-tab[data-v="26"]');
      const x = (await still(p, 2, '.t-menu')).x;
      t.ok(x < .35, 'картинка зеркальная: «…» слева, как на арабском iPhone');
      await shot(p, 'install-9-ar');
    }
  }));
});

// На настоящем iPhone буквы шире, чем в WebKit на Mac (на 4–6 %, с «Жирным шрифтом» — ещё больше): здесь они шире на ~10 %.
// Надписи на картинке не должны ни налезать друг на друга, ни вылезать за край.
for (const lang of ['ru', 'en', 'ar']) scenario(`Шрифт шире, чем здесь (${lang})`, async t => {
  const p = await visit(t, DESK, UA.mac, { ...OLD, lang });
  await p.addStyleTag({ content: '.ip *{letter-spacing:.6px!important} .ip.flat,.ip.flat *{transform:none!important;transition:none!important;animation:none!important}' });
  await openHow(p);
  for (const [dev, v] of [['ios', 18], ['ios', 26], ['ios', 27], ['android'], ['mac']]) {
    await p.click(`.how-tab[data-v="${dev}"]`); if (v) await p.click(`.how-tab[data-v="${v}"]`);
    const bad = await p.evaluate(() => {
      const ip = document.querySelector('.ip'), out = []; ip.classList.add('flat'); // без сдвигов: все сцены меряются сразу
      const text = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
      for (const row of ip.querySelectorAll('.ip-fh,.ip-fr,.ip-r,.ip-btns,.ip-shh,.ip-g,.ip-ask,.mc-bar')) {
        const box = row.getBoundingClientRect(), kids = [...row.children].filter(e => getComputedStyle(e).position !== 'absolute').map(e => { const b = e.getBoundingClientRect(), x = e.textContent && !e.querySelector('.ip-menu') ? text(e) : b, own = !e.children.length && e.textContent && getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)'; return { n: e.textContent.trim() || e.className.baseVal || e.className || e.tagName, l: own ? x.left : Math.min(b.left, x.left), r: own ? x.right : Math.max(b.right, x.right), t: b.top, b: b.bottom }; });
        const pad = parseFloat(getComputedStyle(row).paddingLeft);
        kids.forEach((k, i) => {
          if (k.l < box.left + pad - 1 || k.r > box.right - pad + 1) out.push(`«${k.n}» за краем на ${Math.max(box.left + pad - k.l, k.r - box.right + pad).toFixed(1)}`);
          for (const o of kids.slice(i + 1)) if (k.t < o.b && o.t < k.b && k.l < o.r - .5 && o.l < k.r - .5) out.push(`«${k.n}» на «${o.n}» на ${Math.min(k.r - o.l, o.r - k.l).toFixed(1)}`);
        });
      }
      ip.classList.remove('flat');
      return [...new Set(out)];
    });
    t.ok(!bad.length, `${dev} ${v || ''}: надписи целиком и не налезают` + (bad.length ? ' — ' + bad.join('; ') : ''));
  }
});

/* ---------- прогон: до 7 страниц сразу, отчёт по порядку ---------- */
let passed = 0, failed = 0;
const t0 = Date.now(), queue = [...list];
await Promise.all(Array.from({ length: 7 }, async () => {
  for (let s; (s = queue.shift());) {
    const lines = [];
    const t = { ctxs: [], errors: [], log: m => lines.push(m), ok: (c, m) => { if (c) passed++; else failed++; lines.push((c ? '  ✓ ' : '  ✗ ') + m); return c; } };
    try { await s.run(t); t.ok(!t.errors.length, 'ошибок JavaScript нет' + (t.errors.length ? ': ' + JSON.stringify(t.errors) : '')); } catch (e) { t.ok(false, (e && e.stack || String(e)).split('\n').slice(0, 9).join('\n    ')); if (t.errors.length) t.log('    ошибки страницы: ' + JSON.stringify(t.errors)); }
    await Promise.all(t.ctxs.map(c => c.close().catch(() => {})));
    s.lines = lines;
  }
}));
list.forEach((s, i) => console.log(`${i ? '\n' : ''}${i + 1}. ${s.title}\n${s.lines.join('\n')}`));
await browser.close();
await srv.close();
console.log(`\n${passed} прошло, ${failed} не прошло (${Math.round((Date.now() - t0) / 1000)} с)`);
process.exit(failed ? 1 : 0);
