/** The tills of people who sell here with this pretend bank. Each bill gets a shop code of its own, and only what stands in this book is paid. The shop
 * is told of rupiah and of nothing else: what its customer paid with is between them and whoever they pay from. */
import { RUPIAH_PER_DOLLAR, writeShopCode } from './shops.mjs';

const MOST = 100;
/** Nobody asks a seller where they stand, so their code names no town. */
const CITY = 'Indonesia';
const isBill = (text) => typeof text === 'string' && /^[A-Z0-9]{12,25}$/.test(text);
const idOf = (n) => 'ID9' + String(n).padStart(12, '0');
export function tillBook(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS till_shops(n INTEGER PRIMARY KEY,owner TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS till_bills(bill TEXT PRIMARY KEY,shop INTEGER NOT NULL,name TEXT NOT NULL,minor TEXT NOT NULL,code TEXT NOT NULL UNIQUE);`);
  const shopOf = db.prepare('SELECT n FROM till_shops WHERE owner=?');
  const billOf = db.prepare('SELECT b.code,b.minor,s.owner FROM till_bills b JOIN till_shops s ON s.n=b.shop WHERE b.bill=?');
  const byCode = db.prepare('SELECT shop,name,minor FROM till_bills WHERE code=?');
  return {
    /** Asked again for the same bill, it gives the same code. With another price or for another shop: nothing. */
    write({ owner, name, bill, minor }) {
      if (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/.test(owner) || !isBill(bill)) return null;
      if (
        typeof name !== 'string' ||
        !/^[\x21-\x7e][\x20-\x7e]{0,39}$/.test(name) ||
        typeof minor !== 'string' ||
        !/^[1-9]\d{0,11}$/.test(minor)
      )
        return null;
      const was = billOf.get(bill);
      if (was) return was.owner === owner && was.minor === minor ? { code: was.code } : null;
      db.prepare('INSERT OR IGNORE INTO till_shops(owner) VALUES(?)').run(owner);
      const { n } = shopOf.get(owner);
      const said = 'Simulated ' + name;
      const code = writeShopCode({ id: idOf(n), name: said, city: CITY }, bill, minor);
      db.prepare('INSERT INTO till_bills VALUES(?,?,?,?,?)').run(bill, n, said, minor, code);
      return { code };
    },
    /** The whole code has to be the one that was written: a changed name, price or number is nobody's. */
    read(code) {
      const row = typeof code === 'string' ? byCode.get(code) : undefined;
      if (!row) return null;
      const shop = { name: row.name, city: CITY, tail: idOf(row.shop).slice(-4), country: 'ID', currency: 'IDR' };
      return { token: 'till_' + row.shop, ...shop, minor: row.minor, once: true };
    },
    of(token) {
      const n = /^till_([1-9]\d{0,11})$/.exec(typeof token === 'string' ? token : '')?.[1];
      const known = n && db.prepare('SELECT 1 FROM till_shops WHERE n=?').get(Number(n));
      return known ? { token, currency: 'IDR', perDollar: RUPIAH_PER_DOLLAR } : undefined;
    },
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
