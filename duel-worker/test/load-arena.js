// Только для npm run test:load: та же арена из worker.js, но считает то, что Cloudflare ограничивает в сутки, —
// вызовы объекта (пропуск, WebSocket, сообщения, будильник) и строки SQLite (прочитано / записано).
// Сообщение {"t":"__stats"} отдаёт счётчики. На настоящий сервер не выкладывается (wrangler dev test/load-arena.js).
import worker, { Arena as Base } from '../worker.js';

export default worker;

const wrap = sql => {
  const st = { read: 0, written: 0 };
  return {
    st,
    exec(...a) {
      const c = sql.exec(...a), rows = c.toArray(); // целиком сразу — так счётчики строк уже точные
      st.read += c.rowsRead; st.written += c.rowsWritten;
      return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows[Symbol.iterator](), rowsRead: c.rowsRead, rowsWritten: c.rowsWritten };
    }
  };
};

export class Arena extends Base {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = wrap(this.sql);
    this.calls = { ticket: 0, fetch: 0, msgs: 0, alarms: 0 };
  }
  async ticket(p) { this.calls.ticket++; return super.ticket(p); }
  async fetch(req) { this.calls.fetch++; return super.fetch(req); }
  async alarm() { this.calls.alarms++; return super.alarm(); }
  async webSocketMessage(ws, raw) {
    if (raw === '{"t":"__stats"}') { ws.send(JSON.stringify({ t: '__stats', ...this.calls, rowsRead: this.sql.st.read, rowsWritten: this.sql.st.written, duels: this.duels.size })); return; }
    this.calls.msgs++;
    return super.webSocketMessage(ws, raw);
  }
}
