import { randomUUID } from 'node:crypto';

// A shop which accepts its own passes only. Hand the code directly to the
// till, within the same transaction as its receipt and the issuer outbox.
// No card details, redemption codes or buyer names go to either screen.
export function supplier(db, lookup, stock = 100) {
  db.exec(`CREATE TABLE IF NOT EXISTS pass_stock(slot INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS pass_sales(purchase TEXT PRIMARY KEY, slot INTEGER UNIQUE, minor TEXT NOT NULL, state TEXT NOT NULL);`);
  const available = db.prepare(
    'SELECT slot,code FROM pass_stock WHERE NOT EXISTS (SELECT 1 FROM pass_sales s WHERE s.slot=pass_stock.slot) ORDER BY slot LIMIT 1',
  );
  const add = db.prepare('INSERT OR IGNORE INTO pass_stock VALUES(?,?)');
  if (!db.prepare('SELECT 1 FROM pass_stock LIMIT 1').get()) {
    for (let slot = 1; slot <= stock; slot++) add.run(slot, randomUUID());
  }
  const mark = db.prepare('INSERT INTO pass_sales(purchase,slot,minor,state) VALUES(?,?,?,?)');
  const used = db.prepare('SELECT state FROM pass_sales WHERE purchase=?');
  const accepts = db.prepare('SELECT 1 FROM pass_stock WHERE slot=? AND code=?');
  return (event, fault, save) => {
    if (!event.ask || lookup(event.id)) return save(event);
    const row = lookup(event.ask);
    if (!row) return save(event);
    const ask = JSON.parse(row.payload);
    if (ask.medium !== 'pass') return save(event);
    if (
      row.delivered !== 1 ||
      !JSON.parse(row.result)?.approved ||
      ask.card !== event.card ||
      ask.minor !== event.minor ||
      ask.currency !== event.currency ||
      ask.shop.name !== 'Station Books' ||
      ask.shop.category !== '5942' ||
      ask.minor !== '1265'
    )
      return false;
    if (event.is === 'refund') {
      if (used.get(event.ask)?.state !== 'used' || event.id !== 'return-' + event.ask || lookup('paid-' + event.ask)?.delivered !== 1)
        return false;
      return save(event);
    }
    if (!['cleared', 'released'].includes(event.is) || event.id !== 'paid-' + event.ask || (event.is === 'cleared' && !event.last))
      return false;
    if (fault === 'late') return false;
    db.exec('BEGIN IMMEDIATE');
    try {
      const item = event.is === 'cleared' && fault !== 'empty' ? available.get() : null;
      const ok = item && fault !== 'reject' && accepts.get(item.slot, item.code);
      mark.run(event.ask, item?.slot ?? null, event.minor, ok ? 'used' : 'void');
      const answer = save(ok ? event : { ...event, is: 'released', last: undefined });
      db.exec('COMMIT');
      return answer;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}
