/** Test bank with no outbound requests. The service can only submit or look up
 * its own transfers. Only the owning process can move its clock or lose replies. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
import { onlyForADay } from './daily.mjs';
import { partnerKey } from './partner-key.mjs';
import { rehearsal } from './rehearsal.mjs';
import { isSilent } from './shops.mjs';
import { beside } from './straight.mjs';

const env = process.env;
if (!['dev', 'test'].includes(env.APP_ENV) || env.RAIL_BANK !== 'stand-in' || env.LOCAL_STACK_PUBLIC_ORIGIN)
  throw new Error('Test bank disabled');
const origin = new URL(env.RAIL_BANK_URL);
if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.href !== origin.origin + '/')
  throw new Error('Test bank needs its local address');
const key = readFileSync(env.RAIL_BANK_SECRET_FILE);
if (key.length !== 32) throw new Error('Test bank signing file missing');
// SQLite creates its own book and journal in this process.
process.umask(0o077);
const db = new DatabaseSync(env.TEST_BANK_FILE);
db.exec('CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY,offset INTEGER NOT NULL); INSERT OR IGNORE INTO clock VALUES(1,0)');
const clock = () => Date.now() + db.prepare('SELECT offset FROM clock WHERE id=1').get().offset;
/** Where it takes dollars that wait for it, and whose word on them counts. */
const wallet = partnerKey(key, 'rupiah');
const goesWrong = rehearsal(db, clock);
const book = bankBook(db, clock, wallet.address(), () => goesWrong.slow());
const daily = onlyForADay(book.request, clock);
const first = (q) => (goesWrong.isDaily() ? daily : book.request)(q);
const { PARTNER_NODE: node, PARTNER_TOKEN: token, PARTNER_FILE: file } = env;
/** Beside it one that takes the guest's dollars directly, where the stack has a practice network. Without one there is only this partner. */
const both = node
  ? beside({
      first,
      file,
      clock,
      chain: async () => (await import('./connect/stand-ins/practice-chain.mjs')).practiceChain({ node, token, secret: key }),
      hasBill: (bill) => Boolean(db.prepare('SELECT 1 FROM till_bills WHERE bill=?').get(String(bill))),
    })
  : { request: first };
const sign = (raw) => createHmac('sha256', key).update(raw).digest();
let drop = null;
const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
};
async function handle(req, res) {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/bank') return send(res, 404, {});
  let raw = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    raw += part;
    if (raw.length > 4096) return send(res, 413, {});
  }
  const auth = req.headers['bank-signature'];
  const parts = typeof auth === 'string' ? /^(\d{10})\.([a-f0-9]{64})$/.exec(auth) : null;
  if (
    !parts ||
    Math.abs(Date.now() / 1000 - Number(parts[1])) > 300 ||
    !timingSafeEqual(sign(parts[1] + '.' + raw), Buffer.from(parts[2], 'hex'))
  )
    return send(res, 401, {});
  let q;
  try {
    q = JSON.parse(raw);
  } catch {
    return send(res, 400, {});
  }
  if (goesWrong.isSilent() || goesWrong.isNow('deaf', q.op)) return void res.destroy();
  const result = await both.request(q);
  if (!result) return send(res, 400, {});
  if (result.sign) {
    const signature = await wallet.sign(result.sign);
    delete result.sign;
    result.signature = signature;
  }
  if (goesWrong.isQuiet()) delete result.margin;
  if (goesWrong.isNow('lose', q.op)) return void res.destroy();
  if (q.op === 'submit' && (q.ref === drop || isSilent(q.token))) {
    if (q.ref === drop) drop = null;
    res.destroy();
    return;
  }
  const body = JSON.stringify(q.op === 'daybook' ? goesWrong.statement(result) : result);
  send(res, 200, { body, signature: sign('reply.' + auth + '.' + body).toString('hex') });
}
const server = createServer((req, res) => {
  void handle(req, res).catch(() => send(res, 500, {}));
});
server.listen(Number(origin.port), '127.0.0.1', () => {
  const port = server.address().port;
  if (process.send) process.send({ ready: true, port });
  else if (env.APP_ENV === 'test' && origin.port === '0') process.stdout.write(port + '\n');
});
process.on('message', (m) => {
  if (m?.incoming) return process.send?.({ ok: book.incoming(m.incoming) });
  if (typeof m?.drop === 'string') drop = m.drop;
  if (typeof m?.leave === 'string' && /^\d{1,12}$/.test(m.leave)) book.leave(m.leave);
  if (Number.isSafeInteger(m?.advance) && m.advance >= 0 && m.advance <= 366 * 86400000)
    db.prepare('UPDATE clock SET offset=offset+? WHERE id=1').run(m.advance);
  process.send?.({ ok: true });
});
