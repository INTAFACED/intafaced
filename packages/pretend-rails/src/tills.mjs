/** The tills of people who sell here with this pretend bank. Each bill gets a shop code of its own, and only what stands in this book is paid. The shop
 * is told of rupiah and of nothing else: what its customer paid with is between them and whoever they pay from. */
import { RUPIAH_PER_DOLLAR, writeShopCode } from './shops.mjs';

const MOST = 100;
/** Of a bill from before shops named their town. */
const CITY = 'Indonesia';
/** What a shop code can carry of a name. */
const fits = (text, most) => typeof text === 'string' && text.length <= most && /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(text);
const isOwner = (text) => typeof text === 'string' && /^[a-f0-9-]{36}$/.test(text);
const isBill = (text) => typeof text === 'string' && /^[A-Z0-9]{12,25}$/.test(text);
const idOf = (n) => 'ID9' + String(n).padStart(12, '0');
export function tillBook(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS till_shops(n INTEGER PRIMARY KEY,owner TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS till_bills(bill TEXT PRIMARY KEY,shop INTEGER NOT NULL,name TEXT NOT NULL,minor TEXT NOT NULL,code TEXT NOT NULL UNIQUE);`);
  const add = (table, column) => {
    const has = db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  };
  add('till_shops', 'name');
  add('till_shops', 'city');
  add('till_bills', 'city');
  add('till_bills', 'closed');
  const shopOf = db.prepare('SELECT n,name,city FROM till_shops WHERE owner=?');
  const billOf = db.prepare('SELECT b.code,b.minor,s.owner FROM till_bills b JOIN till_shops s ON s.n=b.shop WHERE b.bill=?');
  const byCode = db.prepare('SELECT shop,name,city,minor,closed FROM till_bills WHERE code=?');
  return {
    /** A shop has one national number for good, whatever it is called later. */
    claim({ owner, name, city }) {
      if (!isOwner(owner) || !fits(name, 25) || !fits(city, 15)) return null;
      db.prepare(
        'INSERT INTO till_shops(owner,name,city) VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET name=excluded.name,city=excluded.city',
      ).run(owner, name, city);
      return { number: idOf(shopOf.get(owner).n) };
    },
    /** Asked again for the same bill, it gives the same code. With another price or for another shop: nothing. */
    write({ owner, bill, minor }) {
      if (!isOwner(owner) || !isBill(bill) || typeof minor !== 'string' || !/^[1-9]\d{0,11}$/.test(minor)) return null;
      const was = billOf.get(bill);
      if (was) return was.owner === owner && was.minor === minor ? { code: was.code } : null;
      const shop = shopOf.get(owner);
      // A shop that hasn't joined takes nothing.
      if (!shop?.name) return null;
      const said = 'Simulated ' + shop.name;
      const code = writeShopCode({ id: idOf(shop.n), name: said, city: shop.city }, bill, minor);
      db.prepare('INSERT INTO till_bills(bill,shop,name,city,minor,code) VALUES(?,?,?,?,?,?)').run(
        bill,
        shop.n,
        said,
        shop.city,
        minor,
        code,
      );
      return { code };
    },
    /** The whole code has to be the one that was written: a changed name, price or number is nobody's. */
    read(code) {
      const row = typeof code === 'string' ? byCode.get(code) : undefined;
      if (!row) return null;
      const number = idOf(row.shop);
      const shop = { number, name: row.name, city: row.city ?? CITY, tail: number.slice(-4), country: 'ID', currency: 'IDR' };
      return { token: 'till_' + row.shop, ...shop, minor: row.minor, once: true, closed: row.closed !== null };
    },
    /** Calls a code off, unless it is paid already. `paidBy` says that of a code. */
    close({ owner, bill }, paidBy) {
      const row = isBill(bill) ? billOf.get(bill) : undefined;
      if (row?.owner !== owner) return null;
      if (paidBy(row.code)) return { state: 'paid' };
      db.prepare("UPDATE till_bills SET closed='1' WHERE bill=?").run(bill);
      return { state: 'closed' };
    },
    of(token) {
      const n = /^till_([1-9]\d{0,11})$/.exec(typeof token === 'string' ? token : '')?.[1];
      const known = n && db.prepare('SELECT 1 FROM till_shops WHERE n=?').get(Number(n));
      return known ? { token, currency: 'IDR', perDollar: RUPIAH_PER_DOLLAR } : undefined;
    },
    ownerOf: (token) => db.prepare('SELECT owner FROM till_shops WHERE n=?').get(Number(String(token).slice(5)) || 0)?.owner,
    /** Which of these bills have their rupiah. `paidBy` says it of a code. Of any other bill nothing is said. */
    received({ owner, bills }, paidBy) {
      if (!Array.isArray(bills) || bills.length > MOST || !bills.every(isBill)) return null;
      const came = bills.flatMap((bill) => {
        const row = billOf.get(bill);
        const paid = row?.owner === owner ? paidBy(row.code) : null;
        return paid ? [{ bill, minor: row.minor, receipt: paid.ref, atMs: String(paid.at) }] : [];
      });
      return { bills: came };
    },
  };
}
