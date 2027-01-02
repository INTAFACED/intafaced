/** Our own shops with a partner that signs them up: their bills as codes, what came for a bill, and what a shop gives back.
 *
 * A refund keeps the rules of a payment (`core.mjs`): written down before it is sent, sent once, and only looked for afterwards. No answer is no answer
 * here either, so svc-bank hears nothing and asks again. All refunds of a payment that could have got there count against what the shop got.
 *
 * `till` of a format gives:
 * - `shop({ owner, name, city })`: `{ number, merchant }`, or null while the partner hasn't signed that shop up.
 * - `bill({ bill, merchant, minor })`: `{ code, theirs, refunds }`. `close(row)`. `paid(row)`: `{ at, receipt }` or null.
 *   `refunds`: false where it gives no guest anything back for this bill. The shop hears that with the code, before anybody pays it.
 * - `refund(one)`: `done` or `refused`. `refunded(one)`: `done` or `missing`. They throw `Unknown`, with `hasIt` where the partner said that it has
 *   this refund: then it is never called refused here, however long it stays out of the partner's list.
 *
 * A partner that took the guest's own dollars sends them back itself, `one.units` of them, and answers `{ state: 'done', came }` with the transaction.
 */
import { Unknown } from './line.mjs';

const MOST = 50;
/** Of a refund: nobody can say yet what became of it. `taken`: the partner has it. */
const OPEN = ['sending', 'unknown', 'taken'];
const isOwner = (owner) => typeof owner === 'string' && /^[a-z0-9-]{1,64}$/.test(owner);
const isBill = (bill) => typeof bill === 'string' && /^[A-Za-z0-9]{1,25}$/.test(bill);
const isRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,64}$/.test(ref);
const isMinor = (minor) => typeof minor === 'string' && /^[1-9]\d{0,11}$/.test(minor);

/** `changed`: our balance with the partner is about to change. `refresh(ref)` asks it about a payment of ours. `unsaid(code)`: the number of
 * one that it was paid with and that svc-bank hasn't told us of yet. `learned(paid)`: in the same step as a word about one of its refunds. `lateMs`: so
 * long what was sent can still get there, which the partner has said in writing. */
export function tillBook({
  db,
  till,
  clock,
  atomic,
  writeLine,
  today,
  changed,
  refresh,
  unsaid,
  learned,
  lateMs,
  isGuests = false,
  places = 0,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS till_shops(owner TEXT PRIMARY KEY,number TEXT NOT NULL,merchant TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS till_bills(bill TEXT PRIMARY KEY,owner TEXT NOT NULL,merchant TEXT NOT NULL,minor TEXT NOT NULL,code TEXT NOT NULL,theirs TEXT NOT NULL,at INTEGER NOT NULL,refunds INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS refunds(n INTEGER PRIMARY KEY,ref TEXT NOT NULL UNIQUE,paid TEXT NOT NULL,owner TEXT NOT NULL,minor TEXT NOT NULL,bill TEXT,day TEXT NOT NULL,
  at INTEGER NOT NULL,state TEXT NOT NULL,done INTEGER,debit TEXT,came TEXT);`);
  db.exec("UPDATE refunds SET state='unknown' WHERE state='sending'");
  const shop = db.prepare('SELECT number,merchant FROM till_shops WHERE owner=?');
  const row = db.prepare('SELECT * FROM till_bills WHERE bill=?');
  const refund = db.prepare('SELECT * FROM refunds WHERE ref=?');
  const underWay = db.prepare("SELECT ref FROM orders WHERE code=? AND state NOT IN ('paid','back','failed','refused','kept','returning')");
  const ofCode = db.prepare("SELECT ref FROM orders WHERE code=? AND state IN ('paid')");
  const told = (one) => {
    if (OPEN.includes(one.state)) throw new Unknown('nobody can say what became of a refund');
    const { ref, paid: of, minor, state, done, debit, came } = one;
    return { ref, of, minor, state, ...(debit && { debit }), ...(state === 'done' && { atMs: String(done), ...(came && { came }) }) };
  };
  const unitsIn = (debit) => BigInt(debit) * 10n ** BigInt(places - 2);
  const learn = (ref, word) =>
    atomic(() => {
      // Two can ask at once. The first answer stands, whichever of them was asked first.
      if (!OPEN.includes(refund.get(ref).state)) return;
      const { state, came = null } = typeof word === 'string' ? { state: word } : word;
      if (isGuests && state === 'done' && !came) throw new Unknown('it doesn’t say where the dollars went back');
      db.prepare('UPDATE refunds SET state=?,done=?,came=? WHERE ref=?').run(state, state === 'done' ? clock() : null, came, ref);
      const { minor, debit } = refund.get(ref);
      if (state === 'done') writeLine.run(ref, 'refund', minor, debit ? String(unitsIn(debit)) : minor, clock());
      learned(refund.get(ref).paid);
    });
  const about = (one) => ({ ...one, of: row.get(one.bill), ...(one.debit && { units: unitsIn(one.debit) }) });
  /** Looks for it once more. Not in its list yet: nobody can say, until nothing that was sent can still get there. */
  async function found(ref) {
    const one = refund.get(ref);
    if (one.state === 'unknown' || one.state === 'taken') {
      const asked = clock();
      const word = await till.refunded(about(one));
      const never = one.state === 'unknown' && lateMs !== undefined && asked - one.at > lateMs;
      if ((word.state ?? word) === 'done') learn(ref, word);
      else if (never) learn(ref, 'refused');
    }
    return told(refund.get(ref));
  }
  const open = db.prepare(`SELECT ref,paid,at FROM refunds WHERE state IN (${OPEN.map((one) => `'${one}'`).join()})`);
  const openOf = (paid) => open.all().filter((one) => paid === undefined || one.paid === paid);
  /** Looks for every refund without an answer, or for those of one payment. One that still has none changes nothing. */
  async function settle(paid) {
    for (const { ref } of openOf(paid))
      await found(ref).catch((err) => {
        if (!(err instanceof Unknown)) throw err;
      });
  }
  async function paid(one) {
    const said = await till.paid(one);
    if (!said) return null;
    // One of ours that our book doesn't know to be paid yet: it is asked about first. Otherwise the sale would name the partner's receipt for good, and
    // nothing of it could ever go back to whoever paid.
    for (const { ref } of ofCode.get(one.code) ? [] : underWay.all(one.code)) await refresh(ref);
    const ref = ofCode.get(one.code)?.ref ?? (await unsaid(one.code));
    return ref || underWay.all(one.code).length === 0 ? { at: said.at, ref: ref ?? said.receipt } : null;
  }
  const answers = {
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
      const same = (was) => (was.owner === owner && was.minor === minor ? { code: was.code, refunds: was.refunds === 1 } : null);
      const [was, at] = [row.get(bill), shop.get(owner)];
      if (was) return same(was);
      if (!at) return null;
      const { code, theirs, refunds = true } = await till.bill({ bill, merchant: at.merchant, minor });
      // Two at once: whichever was written first is the bill.
      const its = [bill, owner, at.merchant, minor, code, theirs, clock(), refunds ? 1 : 0];
      db.prepare('INSERT OR IGNORE INTO till_bills VALUES(?,?,?,?,?,?,?,?)').run(...its);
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
    /** `debit`: the cents that go back to the guest's wallet, where the partner sends them. */
    async refund({ ref, of, owner, minor, debit }) {
      if (!isRef(ref) || !isRef(of) || !isOwner(owner) || !isMinor(minor) || isGuests !== isMinor(debit)) return null;
      const was = refund.get(ref);
      if (was)
        return was.paid === of && was.owner === owner && was.minor === minor && was.debit === (debit ?? null)
          ? found(ref)
          : { ref, state: 'conflict' };
      const sold = db.prepare("SELECT code,units FROM orders WHERE ref=? AND state='paid'").get(of);
      const bill = sold && db.prepare('SELECT bill,minor,refunds FROM till_bills WHERE code=? AND owner=?').get(sold.code, owner);
      atomic(() => {
        const given = db.prepare("SELECT minor,debit FROM refunds WHERE paid=? AND state<>'refused'").all(of);
        const sum = (name, first) => given.reduce((all, one) => all + BigInt(one[name]), BigInt(first));
        const isLeft = !isGuests || (sold && unitsIn(sum('debit', debit)) <= BigInt(sold.units));
        const fits = bill && bill.refunds === 1 && isLeft && sum('minor', minor) <= BigInt(bill.minor);
        db.prepare('INSERT INTO refunds(ref,paid,owner,minor,bill,day,at,state,debit) VALUES(?,?,?,?,?,?,?,?,?)').run(
          ...[ref, of, owner, minor, bill?.bill ?? null, today(), clock(), fits ? 'sending' : 'refused', debit ?? null],
        );
        changed();
      });
      const one = refund.get(ref);
      if (one.state === 'refused') return told(one);
      try {
        learn(ref, await till.refund(about(one)));
      } catch (err) {
        learn(ref, err.hasIt ? 'taken' : 'unknown');
        throw err;
      }
      return told(refund.get(ref));
    },
    refund_lookup: async ({ ref }) =>
      !isRef(ref) ? null : refund.get(ref) ? found(ref) : { ref, state: 'missing', numbers: 'ever', day: today() },
  };
  return { answers, settle, isOpen: (paid, since = -Infinity) => openOf(paid).some((one) => one.at > since) };
}
