import { supplier } from './supplier.mjs';
import { recovery } from './issuer-recovery.mjs';
import { maker, collection } from './maker.mjs';
/** Independent TEST issuer. Only its parent can arrange a fault or advance the test clock.
 * No payment credentials, account balances or external hosts here. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const env = process.env;
if (!['dev', 'test'].includes(env.APP_ENV) || env.RAIL_ISSUER !== 'stand-in') throw new Error('Test issuer disabled');
const origin = new URL(env.RAIL_ISSUER_URL);
const bank = new URL(env.TEST_CARD_BANK_URL);
for (const url of [origin, bank]) {
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.href !== url.origin + '/') {
    throw new Error('Test issuer requires two local origins');
  }
}
const secret = readFileSync(env.RAIL_ISSUER_SECRET_FILE);
if (secret.length < 32) throw new Error('Test issuer signing key missing');
// SQLite creates the database and its side files in this process.
process.umask(0o077);
const db = new DatabaseSync(env.TEST_ISSUER_FILE);
db.exec(`PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS events(
    id TEXT PRIMARY KEY, request TEXT NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL,
    result TEXT, advice TEXT, delivered INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS clock (id INTEGER PRIMARY KEY, offset INTEGER NOT NULL);
  INSERT OR IGNORE INTO clock VALUES(1,0);`);
const now = () => Date.now() + db.prepare('SELECT offset FROM clock WHERE id=1').get().offset;
const metal = collection(db, env.RAIL_MAKER, { now, key: secret });
const sample = maker(db, env.RAIL_MAKER, now);
const sign = (stamp, raw) =>
  createHmac('sha256', secret)
    .update(stamp + '.' + raw)
    .digest('hex');
function signature(raw) {
  const stamp = Math.floor(Date.now() / 1000);
  return 't=' + stamp + ',v1=' + sign(stamp, raw);
}
function signed(req, raw) {
  const m = /^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(req.headers['issuer-signature']);
  return m && Math.abs(Date.now() - Number(m[1]) * 1000) <= 300000 && timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(m[1], raw)));
}
const faults = new Map();
const running = new Map();
const lookup = (id) => db.prepare('SELECT * FROM events WHERE id=?').get(id);
const fulfill = supplier(db, lookup);
const save = db.prepare('UPDATE events SET result=?,advice=? WHERE id=? AND result IS NULL');
async function post(raw, ms) {
  const res = await fetch(new URL('/test-issuer/notice', bank), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(ms),
    body: raw,
    headers: { 'content-type': 'application/json', 'issuer-signature': signature(raw) },
  });
  if ([400, 409].includes(res.status)) return { refused: true };
  if (!res.ok) throw new Error('Bank did not accept this notice');
  return res.json();
}
async function deliver(row) {
  if (!row.advice || row.delivered) return;
  const answer = await post(row.advice, 2000);
  if (answer.refused) {
    db.prepare('UPDATE events SET delivered=-1 WHERE id=?').run(row.id);
    return;
  }
  if (answer.received !== true) throw new Error('No receipt');
  db.prepare('UPDATE events SET delivered=1 WHERE id=?').run(row.id);
}
async function decide(row, fault) {
  const notice = JSON.parse(row.payload);
  if (notice.is !== 'ask') {
    // A lost stand-in decision can leave the bank unaware of this purchase.
    // Finish its original advice before sending a release or capture.
    const purchase = notice.ask && lookup(notice.ask);
    if (purchase && !purchase.delivered && JSON.parse(purchase.payload).is === 'ask') {
      await run(purchase.id);
      if (!lookup(purchase.id).delivered) throw new Error('Purchase decision still pending');
    }
    const answer = await post(row.payload, 2000);
    if (answer.received !== true && !answer.refused) throw new Error('No receipt');
    db.prepare('UPDATE events SET result=?,delivered=? WHERE id=?').run(JSON.stringify(answer), answer.refused ? -1 : 1, row.id);
    return;
  }
  let approved = false;
  let source = 'timeout';
  const left = Math.min(2000, notice.answerBy - Date.now());
  if (left > 0 && fault !== 'down' && fault !== 'stand-in') {
    try {
      const answer = await post(row.payload, left);
      if (answer.refused) {
        db.prepare('UPDATE events SET result=?,delivered=-1 WHERE id=?').run(
          JSON.stringify({ approved: false, source: 'refused' }),
          row.id,
        );
        return;
      }
      if (Date.now() <= notice.answerBy && fault !== 'late' && typeof answer.approved === 'boolean') {
        approved = answer.approved;
        source = 'bank';
      }
    } catch {
      /* The bank may have held the amount. Send the issuer's final decision below. */
    }
  } else if (fault === 'stand-in') {
    approved = true;
    source = 'stand-in';
  }
  const result = { approved, source };
  const advice = { ...notice, ...result, is: 'advice', ask: notice.id, id: 'advice:' + notice.id };
  save.run(JSON.stringify(result), JSON.stringify(advice), row.id);
}
function reply(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(s);
async function handle(req, res) {
  const url = new URL(req.url, origin);
  if (req.method === 'GET' && req.url === '/health') return reply(res, 200, { ok: true });
  if (req.method === 'GET') {
    if (!signed(req, req.url)) return reply(res, 401, {});
    if (url.pathname === '/statement') {
      const day = url.searchParams.get('day');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return reply(res, 400, {});
      const events = db.prepare('SELECT payload,result,delivered FROM events WHERE day=? ORDER BY rowid').all(day);
      return reply(res, 200, { day, asOf: now(), events });
    }
    const id = url.searchParams.get('id');
    if (url.pathname !== '/history' || !validId(id)) return reply(res, 404, {});
    const row = lookup(id);
    return row ? reply(res, 200, row) : reply(res, 404, {});
  }
  if (req.method !== 'POST' || req.url !== '/events') return reply(res, 404, {});
  let raw = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    raw += part;
    if (raw.length > 8192) return reply(res, 413, {});
  }
  if (!signed(req, raw)) return reply(res, 401, {});
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return reply(res, 400, {});
  }
  if (event?.is === 'metal') {
    const fault = faults.get(event.card);
    faults.delete(event.card);
    if (fault === 'fail') return reply(res, 503, {});
    if (fault === 'slow') await new Promise((done) => setTimeout(done, 2500));
    const result = metal(event);
    if (fault === 'drop') return res.destroy();
    if (fault === 'duplicate') metal(event);
    return result ? reply(res, 200, result) : reply(res, 400, {});
  }
  if (event?.is === 'sample') {
    const result = sample(event);
    return result ? reply(res, 200, result) : reply(res, 400, {});
  }
  if (
    !validId(event?.id) ||
    !validId(event.card) ||
    !['ask', 'cleared', 'released', 'refund', 'dispute', 'won', 'lost'].includes(event.is) ||
    typeof event.minor !== 'string' ||
    !/^[1-9]\d{0,14}$/.test(event.minor) ||
    event.currency !== 'USD' ||
    (event.is !== 'ask' && !(validId(event.ask) || (event.is === 'cleared' && event.ask === null)))
  )
    return reply(res, 400, {});
  const { id } = event;
  if (event.is === 'ask' && event.medium === 'metal' && !lookup(id) && metal({ card: event.card, action: 'metalRead' })?.state !== 'active')
    return reply(res, 409, { state: 'inactive' });
  const at = now();
  const fault = faults.get(id);
  faults.delete(id);
  const record = (step) => {
    const payload = JSON.stringify({ ...step, at, answerBy: Date.now() + 2000 });
    db.prepare('INSERT OR IGNORE INTO events(id,request,day,payload) VALUES(?,?,?,?)').run(
      id,
      raw,
      new Date(at).toISOString().slice(0, 10),
      payload,
    );
    return true;
  };
  if (!fulfill(event, fault, record)) return reply(res, 503, { state: 'pending' });
  const row = lookup(id);
  if (row.request !== raw) return reply(res, 409, {});
  await run(id, fault);
  const done = lookup(id);
  if (done.delivered === -1) return reply(res, 409, { state: 'refused' });
  if (fault === 'duplicate') await post(done.advice ?? row.payload, 2000);
  if (fault === 'drop') return res.destroy();
  return reply(res, 200, JSON.parse(done.result));
}
async function settle(id, fault) {
  const row = lookup(id);
  if (!row.result) await decide(row, fault);
  const done = lookup(id);
  if (fault !== 'delay-advice' && done.advice && !done.delivered) {
    try {
      await deliver(done);
    } catch {
      db.prepare('UPDATE recovery SET due=? WHERE id=?').run(Date.now() + 2000, id);
    }
  }
}
function run(id, fault) {
  if (!running.has(id))
    running.set(
      id,
      settle(id, fault).finally(() => running.delete(id)),
    );
  return running.get(id);
}
const sweep = recovery({ db, now, run });
const server = createServer((req, res) => {
  void handle(req, res).catch(() => reply(res, 503, { state: 'unclear' }));
});
server.listen(Number(origin.port), '127.0.0.1', () => process.send?.({ ready: true, port: server.address().port }));
process.on('message', async (m) => {
  if (m.recover) await sweep(true);
  if (m.fault && validId(m.id)) faults.set(m.id, m.fault);
  if (Number.isSafeInteger(m.advance) && m.advance > 0 && m.advance <= 31536000000) {
    db.prepare('UPDATE clock SET offset=offset+? WHERE id=1').run(m.advance);
    await sweep(true);
  }
  process.send?.({ set: true });
});
process.on('disconnect', () => server.close());
