/** A second pretend partner beside the one in `bank.mjs`: it takes a guest's dollars straight from their own wallet, and pays the shop. The bank asks at one door
 * and hears who pays with each price, so what belongs to the second one is told apart here:
 *
 * - its practice shops (`straightCodes` in `shops.mjs`), one that is paid and one whose dollars come back,
 * - the bills of whoever calls their own shop `STRAIGHT_SHOP`. That one also gives money back. So does `COMES_BACK_STRAIGHT`, whose sales come back by themselves
 *   (`comes-back.mjs`),
 * - and every payment and refund of those, for good, whatever the shop is called later.
 *
 * Everything else stays with the first one. Practice dollars on a practice network of this computer and nothing else: `practice-chain.mjs` refuses any other, and
 * an address counts only with the pretend key's signature, which stands for no real network (`packages/personal-pay-vault/src/straight.ts`). */
import { DatabaseSync } from 'node:sqlite';
import { BACK_AFTER_MS, COMES_BACK_STRAIGHT } from './comes-back.mjs';
import { connection } from './connect/core.mjs';
import { format } from './connect/formats/from-guest.mjs';
import { Unknown } from './connect/line.mjs';
import { standIn } from './connect/stand-ins/from-guest.mjs';
import { readStraightCode, straightCodes } from './shops.mjs';

export const STRAIGHT_SHOP = 'Warung Langsung';
const itsShops = [STRAIGHT_SHOP, COMES_BACK_STRAIGHT];
/** Whoever tries this waits for their dollars at the table, so they are back soon. */
const BACK_MS = 60_000;
const TERMS = { doubtMs: 20_000, lateMs: 300_000, margin: 'allowed' };
/** The statement says the lines of both, and first all of the first one's. So these come after any of those. */
const AFTER = 1_000_000_000_000n;
/** So many lines fit into one answer. */
const PAGE = 200;

/** `first`: what the partner in `bank.mjs` answers. `file`: where the second one's own book lies. `chain`: gives its practice network, or fails while there is
 * none yet. `hasBill`: whether the first one has written this bill. */
export function beside({ first, file, clock, chain, hasBill }) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec('CREATE TABLE IF NOT EXISTS straight_shops(owner TEXT PRIMARY KEY)');
  /** A shop has one national number, whoever pays it. The first one gives it. */
  const numbers = new Map();
  let standing = null;
  const opens = async () => {
    const reads = (code) => readStraightCode(code);
    const partner = await standIn({
      clock,
      chain: await chain(),
      reads,
      numberOf: (owner) => numbers.get(owner),
      givesBack: true,
      backAfter: BACK_MS,
      takesBack: (name) => (name === COMES_BACK_STRAIGHT ? BACK_AFTER_MS : undefined),
      db,
    });
    const its = format({ origin: partner.origin, clock, keys: partner.keys, terms: TERMS });
    return { ...connection({ db, clock, format: its }), close: partner.close, hands: partner.book.hands };
  };
  /** The network can come up after this does. Until then nobody can say anything about these payments, and each question tries again. */
  const second = async () => {
    standing ??= opens().catch((cause) => {
      standing = null;
      throw new Unknown('the practice network isn’t there', { cause });
    });
    return standing;
  };
  const ask = async (q) => (await second()).request(q);
  /** Before it stood for the first time, it has no book. */
  const isThere = (table) => Boolean(db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table));
  /** What is paid is never asked about again before the statement is written. So whatever has come back by itself is asked about here, and stands in it. */
  async function hearsBack() {
    const { hands } = await second();
    for (const { ref } of db.prepare("SELECT ref FROM orders WHERE state='paid'").all())
      if (hands.isBack(ref)) await ask({ op: 'lookup', ref });
  }
  const has = (table, column, value) =>
    typeof value === 'string' && isThere(table) && Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE ${column}=?`).get(value));
  const isUsed = () => isThere('orders') && Boolean(db.prepare('SELECT 1 FROM orders LIMIT 1').get());
  const isCode = (code) => readStraightCode(code) !== null || has('till_bills', 'code', code);
  const isPayment = (ref) => ['holds', 'orders', 'cancelled'].some((table) => has(table, 'ref', ref));
  const isBill = (bill) => has('till_bills', 'bill', bill);
  /** What its lines come to in rupiah before `at`. Nothing of ours lies there, so its own balance says nothing about them. */
  const upTo = (at) =>
    BigInt(db.prepare('SELECT CAST(coalesce(sum(CAST(minor AS INTEGER)),0) AS TEXT) AS sum FROM lines WHERE at<?').get(Number(at)).sum);

  /** One statement over both. The balance in it goes down by what either has paid out, so it follows from the lines. */
  async function daybook(q) {
    const after = /^\d{1,15}$/.test(q.after) ? BigInt(q.after) : null;
    if (after === null) return null;
    const isFirst = after < AFTER;
    const one = await first({ ...q, after: isFirst ? q.after : '0' });
    if (!one || !isUsed()) return one;
    if (isFirst) await hearsBack();
    // From the beginning, so that it asks about every open payment before it says what the day was.
    const two = await ask({ ...q, after: isFirst ? '0' : String(after - AFTER) });
    if (!two) return null;
    const began = db
      .prepare('SELECT CAST(min(at) AS TEXT) AS at FROM lines WHERE at>=? AND at<?')
      .get(Number(two.sinceMs), Number(two.untilMs)).at;
    const both = {
      ...one,
      sinceMs: String(Math.min(Number(one.sinceMs), Number(began ?? one.sinceMs))),
      opening: String(BigInt(one.opening) + upTo(two.sinceMs)),
      closing: String(BigInt(one.closing) + upTo(two.untilMs)),
    };
    const its = two.lines.map(({ seq, ref, kind, minor, atMs }) => ({ seq: String(BigInt(seq) + AFTER), ref, kind, minor, atMs }));
    if (!isFirst) return { ...both, lines: its, more: two.more };
    // Too many for one answer: the second one's lines are the next page.
    if (one.more || one.lines.length + its.length > PAGE) return { ...both, more: true };
    return { ...both, lines: [...one.lines, ...its], more: two.more };
  }

  const answers = {
    shops: async (q) => {
      const { codes } = await first(q);
      // Offered only while it can be paid.
      return {
        codes: await second().then(
          () => [...codes, ...straightCodes()],
          () => codes,
        ),
      };
    },
    shop: (q) => (isCode(q.code) ? ask(q) : first(q)),
    quote: (q) => (has('shops', 'token', q.token) ? ask(q) : first(q)),
    hold: (q) => (isCode(q.code) ? ask(q) : first(q)),
    /** Whom it knows. A real one checks who somebody is before it gives them a number. This one knows everybody on a practice stack. */
    guest: async () => ({ guest: (await second()).hands.guest('known') }),
    async claim(q) {
      const said = await first(q);
      if (!said) return said;
      if (!itsShops.includes(q.name)) db.prepare('DELETE FROM straight_shops WHERE owner=?').run(q.owner);
      else {
        numbers.set(q.owner, said.number);
        await ask(q);
        db.prepare('INSERT OR IGNORE INTO straight_shops VALUES(?)').run(q.owner);
      }
      return said;
    },
    async bill(q) {
      if (isBill(q.bill)) return ask(q);
      // A bill that the first one has written already stays there, whatever the shop is called now.
      return has('straight_shops', 'owner', q.owner) && !hasBill(q.bill) ? ask(q) : first(q);
    },
    close: (q) => (isBill(q.bill) ? ask(q) : first(q)),
    async received(q) {
      if (!Array.isArray(q.bills)) return first(q);
      const its = q.bills.filter(isBill);
      if (its.length === 0) return first(q);
      const [one, two] = [await first({ ...q, bills: q.bills.filter((bill) => !its.includes(bill)) }), await ask({ ...q, bills: its })];
      return one && two && { bills: [...one.bills, ...two.bills] };
    },
    refund: (q) => (has('orders', 'ref', q.of) ? ask(q) : first(q)),
    refund_lookup: (q) => (has('refunds', 'ref', q.ref) ? ask(q) : first(q)),
    async days(q) {
      const one = await first(q);
      if (!isUsed()) return one;
      await hearsBack();
      return { days: [...new Set([...one.days, ...(await ask(q)).days])].sort() };
    },
    daybook,
  };
  for (const op of ['lookup', 'cancel', 'release', 'submit']) answers[op] = (q) => (isPayment(q.ref) ? ask(q) : first(q));
  return {
    request: async (q) => (Object.hasOwn(answers, q?.op) ? answers[q.op](q) : first(q)),
    /** Only for a test: what goes wrong there, and its end. */
    second,
    async close() {
      const its = await standing?.catch(() => null);
      await its?.close();
      db.close();
    },
  };
}
