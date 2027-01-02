/** What this pretend partner gives for a dollar. It follows the market it is told of in steps, and a price it has said once holds: the same rupiah cost
 * the same dollars when the payment comes, also after its rate has moved. */
import { RUPIAH_PER_DOLLAR } from './shops.mjs';

/** So far away, in one of so many parts, it takes the market's rate. */
const STEP = 500n;

export function rateBook(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS rate(id INTEGER PRIMARY KEY CHECK(id=1),market TEXT NOT NULL,hides INTEGER NOT NULL);
 INSERT OR IGNORE INTO rate VALUES(1,'${RUPIAH_PER_DOLLAR}',0);
 CREATE TABLE IF NOT EXISTS quoted(token TEXT NOT NULL,minor TEXT NOT NULL,debit TEXT NOT NULL,PRIMARY KEY(token,minor,debit));`);
  const row = db.prepare('SELECT market,hides FROM rate WHERE id=1');
  const perDollar = () => {
    const { market, hides } = row.get();
    return (BigInt(market) * BigInt(10_000 - hides)) / 10_000n;
  };
  const note = db.prepare('INSERT OR IGNORE INTO quoted VALUES(?,?,?)');
  const held = db.prepare('SELECT 1 FROM quoted WHERE token=? AND minor=? AND debit=?');
  return {
    perDollar,
    /** Its own rate, once it has heard the market's. */
    hear(market) {
      if (typeof market !== 'string' || !/^[1-9]\d{3,5}$/.test(market)) return null;
      const was = BigInt(row.get().market);
      const away = BigInt(market) > was ? BigInt(market) - was : was - BigInt(market);
      if (away * STEP > was) db.prepare('UPDATE rate SET market=? WHERE id=1').run(market);
      return { perDollar: String(perDollar()) };
    },
    said: ({ token, minor, debit }) => void note.run(token, minor, debit),
    holds: ({ token, minor, debit }) => typeof debit === 'string' && Boolean(held.get(token, minor, debit)),
  };
}
