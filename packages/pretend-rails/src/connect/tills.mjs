/** Our own shops with a partner that signs them up: their bills as codes, what came for a bill, and what a shop gives back.
 *
 * A refund keeps the rules of a payment (`core.mjs`): written down before it is sent, sent once, and only looked for afterwards. No answer is no answer
 * here either, so svc-bank hears nothing and asks again. All refunds of a payment that could have got there count against what the shop got.
 *
 * `till` of a format gives:
 * - `shop({ owner, name, city })`: `{ number, merchant }`, or null while the partner hasn't signed that shop up.
 * - `bill({ bill, merchant, minor })`: `{ code, theirs }`. `close(row)`. `paid(row)`: `{ at, receipt }` or null.
 * - `refunds`: false where it never gives a guest anything back. The shop hears that with the code, before anybody pays it.
 * - `refund(one)`: `done` or `refused`. `refunded(one)`: `done` or `missing`. They throw `Unknown`.
 */
import { Unknown } from './line.mjs';

const MOST = 50;
const isOwner = (owner) => typeof owner === 'string' && /^[a-z0-9-]{1,64}$/.test(owner);
const isBill = (bill) => typeof bill === 'string' && /^[A-Za-z0-9]{1,25}$/.test(bill);
const isRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,64}$/.test(ref);
const isMinor = (minor) => typeof minor === 'string' && /^[1-9]\d{0,11}$/.test(minor);

/** `changed`: our balance with the partner is about to change. */
export function tillBook({ db, till, clock, atomic, writeLine, today, changed }) {
  db.exec(`CREATE TABLE IF NOT EXISTS till_shops(owner TEXT PRIMARY KEY,number TEXT NOT NULL,merchant TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS till_bills(bill TEXT PRIMARY KEY,owner TEXT NOT NULL,merchant TEXT NOT NULL,minor TEXT NOT NULL,code TEXT NOT NULL,theirs TEXT NOT NULL,at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS refunds(n INTEGER PRIMARY KEY,ref TEXT NOT NULL UNIQUE,paid TEXT NOT NULL,owner TEXT NOT NULL,minor TEXT NOT NULL,bill TEXT,day TEXT NOT NULL,
  at INTEGER NOT NULL,state TEXT NOT NULL,done INTEGER);`);
  db.exec("UPDATE refunds SET state='unknown' WHERE state='sending'");
  const shop = db.prepare('SELECT number,merchant FROM till_shops WHERE owner=?');
  const row = db.prepare('SELECT * FROM till_bills WHERE bill=?');
  const refund = db.prepare('SELECT * FROM refunds WHERE ref=?');
  const ofCode = db.prepare("SELECT ref FROM orders WHERE code=? AND state IN ('paid')");
  const told = (one) => {
    if (one.state === 'unknown' || one.state === 'sending') throw new Unknown('nobody can say what became of a refund');
    const { ref, paid: of, minor, state, done } = one;
    return { ref, of, minor, state, ...(state === 'done' ? { atMs: String(done) } : {}) };
  };
  const learn = (ref, state) =>
    atomic(() => {
      db.prepare('UPDATE refunds SET state=?,done=? WHERE ref=?').run(state, state === 'done' ? clock() : null, ref);
      const { minor } = refund.get(ref);
      if (state === 'done') writeLine.run(ref, 'refund', minor, minor, clock());
    });
  const about = (one) => ({ ...one, of: row.get(one.bill) });
  /** Looks for it once more. Not in its list yet: nobody can say. */
  async function found(ref) {
    const one = refund.get(ref);
    if (one.state === 'unknown' && (await till.refunded(about(one))) === 'done') learn(ref, 'done');
    return told(refund.get(ref));
  }
  async function paid(one) {
    const said = await till.paid(one);
    return said && { at: said.at, ref: ofCode.get(one.code)?.ref ?? said.receipt };
  }
  return {
    async claim({ owner, name, city }) {
      if (!isOwner(owner) || typeof name !== 'string' || typeof city !== 'string') return null;
      const signed = await till.shop({ owner, name, city });
      if (!signed) return null;
      db.prepare('INSERT INTO till_shops VALUES(?,?,?) ON CONFLICT(owner) DO NOTHING').run(owner, signed.number, signed.merchant);
      return { number: shop.get(owner).number };
    },
    /** Asked again for the same bill, it gives the same code. With another price or for another shop: nothing. */
    async bill({ owner, bill, minor }) {
      if (!isOwner(owner) || !isBill(bill) || !isMinor(minor)) return null;
      const same = (was) => (was.owner === owner && was.minor === minor ? { code: was.code, refunds: till.refunds !== false } : null);
      const [was, at] = [row.get(bill), shop.get(owner)];
      if (was) return same(was);
      if (!at) return null;
      const { code, theirs } = await till.bill({ bill, merchant: at.merchant, minor });
      // Two at once: whichever was written first is the bill.
      db.prepare('INSERT OR IGNORE INTO till_bills VALUES(?,?,?,?,?,?,?)').run(bill, owner, at.merchant, minor, code, theirs, clock());
      return same(row.get(bill));
    },
    async close({ owner, bill }) {
      const one = isBill(bill) ? row.get(bill) : undefined;
      if (one?.owner !== owner) return null;
      if (await paid(one)) return { state: 'paid' };
      await till.close(one);
      // Somebody may have paid just before it closed.
      return { state: (await paid(one)) ? 'paid' : 'closed' };
    },
    async received({ owner, bills }) {
      if (!Array.isArray(bills) || bills.length > MOST || !bills.every(isBill)) return null;
      const its = bills.map((bill) => row.get(bill)).filter((one) => one?.owner === owner);
      const came = await Promise.all(its.map(async (one) => ({ one, is: await paid(one) })));
      return {
        bills: came.flatMap(({ one, is }) => (is ? [{ bill: one.bill, minor: one.minor, receipt: is.ref, atMs: String(is.at) }] : [])),
      };
    },
    async refund({ ref, of, owner, minor }) {
      if (!isRef(ref) || !isRef(of) || !isOwner(owner) || !isMinor(minor)) return null;
      const was = refund.get(ref);
      if (was) return was.paid === of && was.owner === owner && was.minor === minor ? found(ref) : { ref, state: 'conflict' };
      const code = db.prepare("SELECT code FROM orders WHERE ref=? AND state='paid'").get(of)?.code;
      const bill = code && db.prepare('SELECT bill,minor FROM till_bills WHERE code=? AND owner=?').get(code, owner);
      atomic(() => {
        const given = db.prepare("SELECT minor FROM refunds WHERE paid=? AND state<>'refused'").all(of);
        const sum = given.reduce((all, one) => all + BigInt(one.minor), BigInt(minor));
        const fits = bill && sum <= BigInt(bill.minor);
        db.prepare('INSERT INTO refunds(ref,paid,owner,minor,bill,day,at,state) VALUES(?,?,?,?,?,?,?,?)').run(
          ...[ref, of, owner, minor, bill?.bill ?? null, today(), clock(), fits ? 'sending' : 'refused'],
        );
        changed();
      });
      const one = refund.get(ref);
      if (one.state === 'refused') return told(one);
      try {
        learn(ref, await till.refund(about(one)));
      } catch (err) {
        learn(ref, 'unknown');
        throw err;
      }
      return told(refund.get(ref));
    },
    refund_lookup: async ({ ref }) =>
      !isRef(ref) ? null : refund.get(ref) ? found(ref) : { ref, state: 'missing', numbers: 'ever', day: today() },
  };
}
