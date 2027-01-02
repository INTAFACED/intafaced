/** A test sample travels only to a simulated collection point. The maker receives
 * no address, card number, account or spending details. One sample per card. */
const steps = ['none', 'ordered', 'sent', 'delivered', 'activated'];
const actions = ['read', 'order', 'send', 'receive', 'activate'];
export function maker(db, setting, now) {
  if (setting !== 'stand-in') return () => null;
  db.exec('CREATE TABLE IF NOT EXISTS samples(card TEXT NOT NULL, step INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(card,step))');
  const last = db.prepare('SELECT step,at FROM samples WHERE card=? ORDER BY step DESC LIMIT 1');
  const store = db.prepare('INSERT INTO samples(card,step,at) VALUES(?,?,?)');
  return (event) => {
    const { card, action } = event;
    const next = actions.indexOf(action);
    if (
      typeof card !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(card) ||
      next < 0 ||
      Object.keys(event).some((k) => !['card', 'is', 'action'].includes(k))
    )
      return null;
    const current = last.get(card)?.step ?? 0;
    if (next > current + 1) return null;
    if (next === current + 1) store.run(card, next, now());
    const row = last.get(card);
    return { card, state: steps[row?.step ?? 0], at: row ? String(row.at) : null, simulated: true };
  };
}

// The test printer is separate from the customer app, history and support.
// The issuer knows the same test key across restarts. Never persist the print.
import { createHmac, timingSafeEqual } from 'node:crypto';
export function printForCollection(key, card) {
  return createHmac('sha256', key)
    .update('collection/v1/' + card)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
}

export function printOrder(db, key, card) {
  if (key.length < 32 || !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(card)) return null;
  const row = db
    .prepare(
      `SELECT ordered FROM metal_orders WHERE card=? AND active=0
    AND (SELECT count(*) FROM metal_misses WHERE card=metal_orders.card)<3`,
    )
    .get(card);
  if (!row || Date.now() + db.prepare('SELECT offset FROM clock WHERE id=1').get().offset - row.ordered < 10000) return null;
  return printForCollection(key, card);
}

export function collection(db, setting, { now, key }) {
  if (setting !== 'stand-in') return () => null;
  db.exec(`CREATE TABLE IF NOT EXISTS metal_orders(
    card TEXT PRIMARY KEY, ordered INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS metal_misses(
    card TEXT NOT NULL, attempt TEXT NOT NULL, PRIMARY KEY(card,attempt));`);
  const order = db.prepare('INSERT OR IGNORE INTO metal_orders(card,ordered) VALUES(?,?)');
  const find = db.prepare('SELECT ordered,active FROM metal_orders WHERE card=?');
  const misses = db.prepare('SELECT count(*) AS n FROM metal_misses WHERE card=?');
  const miss = db.prepare('INSERT OR IGNORE INTO metal_misses VALUES(?,?)');
  const activate = db.prepare('UPDATE metal_orders SET active=1 WHERE card=?');
  return ({ card, action, proof }) => {
    if (
      typeof card !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(card) ||
      !['metalRead', 'metalOrder', 'metalActivate'].includes(action) ||
      (action === 'metalActivate' ? typeof proof !== 'string' || !/^[A-F0-9]{12}$/.test(proof) : proof !== undefined)
    )
      return null;
    const at = now();
    if (action === 'metalOrder') order.run(card, at);
    const row = find.get(card);
    const view = (state, left = 3) => ({ card, simulated: true, state, left });
    if (!row) return view('none');
    if (row.active) return view('active');
    if (at - row.ordered < 5000) return view('making');
    if (at - row.ordered < 10000) return view('sent');
    if (action === 'metalActivate' && misses.get(card).n < 3) {
      if (timingSafeEqual(Buffer.from(printForCollection(key, card)), Buffer.from(proof))) {
        activate.run(card);
        return view('active');
      }
      // A transport replay of a failed attempt counts only once.
      miss.run(
        card,
        createHmac('sha256', key)
          .update('attempt/' + card + '/' + proof)
          .digest('hex'),
      );
    }
    const left = 3 - misses.get(card).n;
    return view(left ? 'delivered' : 'locked', left);
  };
}
