// Only the test process can simulate the sending bank. The signed service door
// can assign an account and read its statement. It cannot create a deposit.
import { randomBytes, randomUUID } from 'node:crypto';
const valid = (s) => typeof s === 'string' && /^[a-z0-9_-]{1,96}$/.test(s);
export function incomingBook(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS assigned(owner TEXT PRIMARY KEY,account TEXT UNIQUE NOT NULL,reference TEXT UNIQUE NOT NULL);
 CREATE TABLE IF NOT EXISTS deposits(ref TEXT PRIMARY KEY,account TEXT NOT NULL,cents TEXT NOT NULL,reference TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS arrivals(seq INTEGER PRIMARY KEY,ref TEXT NOT NULL,state TEXT NOT NULL,UNIQUE(ref,state));`);
  db.exec('CREATE TABLE IF NOT EXISTS bank_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), book_id TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO bank_identity VALUES(1,?)').run(randomUUID());
  // A restore can reuse both a sequence and a payment reference. Give each
  // actual entry its own durable identity, including rows from older books.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('arrivals') WHERE name='mark'").get())
    db.exec('ALTER TABLE arrivals ADD COLUMN mark TEXT');
  db.exec('UPDATE arrivals SET mark=lower(hex(randomblob(16))) WHERE mark IS NULL');
  const head = db.prepare(
    'SELECT book_id AS bookId, CAST((SELECT coalesce(max(seq),0) FROM arrivals) AS TEXT) AS headSeq FROM bank_identity WHERE singleton=1',
  );
  const status = () => ({ ...head.get() });
  const account = db.prepare('SELECT account,reference FROM assigned WHERE owner=?');
  const find = db.prepare('SELECT account,cents,reference FROM deposits WHERE ref=?');
  const record = db.prepare('INSERT OR IGNORE INTO arrivals(ref,state,mark) VALUES(?,?,lower(hex(randomblob(16))))');
  function assign(owner) {
    if (!valid(owner)) return null;
    const saved = account.get(owner);
    if (saved) return saved;
    const ticket = () => randomBytes(10).toString('hex').toUpperCase();
    db.prepare('INSERT INTO assigned VALUES(?,?,?)').run(owner, 'TEST-' + ticket(), 'IN-' + ticket());
    return account.get(owner);
  }
  function read({ owner, after }) {
    if (!valid(owner) || typeof after !== 'string' || !/^(?:0|[1-9]\d{0,17})$/.test(after)) return null;
    const saved = account.get(owner);
    if (!saved) return null;
    const anchor = db
      .prepare(
        `SELECT a.ref,a.state,a.mark,d.cents FROM arrivals a JOIN deposits d ON a.ref=d.ref
        WHERE d.account=? AND a.seq=?`,
      )
      .get(saved.account, BigInt(after));
    const events = db
      .prepare(
        `SELECT CAST(a.seq AS TEXT) AS seq,a.ref,a.state,a.mark,d.cents
  FROM arrivals a JOIN deposits d ON a.ref=d.ref WHERE d.account=? AND a.seq>? ORDER BY a.seq LIMIT 32`,
      )
      .all(saved.account, BigInt(after));
    return { ...saved, ...status(), anchor: anchor ?? null, events };
  }
  function recordIncoming(q) {
    if (!valid(q?.ref)) return false;
    const old = find.get(q.ref);
    if (q.kind === 'recall') {
      if (!old || old.account !== q.account) return false;
      record.run(q.ref, 'recalled');
      return true;
    }
    if (
      q.kind !== 'deposit' ||
      typeof q.account !== 'string' ||
      typeof q.cents !== 'string' ||
      !/^[1-9]\d{0,11}$/.test(q.cents) ||
      typeof q.reference !== 'string' ||
      q.reference.length > 80
    )
      return false;
    if (old) return old.account === q.account && old.cents === q.cents && old.reference === q.reference;
    const row = db.prepare('SELECT reference FROM assigned WHERE account=?').get(q.account);
    if (!row) return false;
    db.prepare('INSERT INTO deposits VALUES(?,?,?,?)').run(q.ref, q.account, q.cents, q.reference);
    record.run(q.ref, q.reference === row.reference ? 'matched' : q.reference ? 'different' : 'missing');
    return true;
  }
  return { assign, read, recordIncoming, status };
}
