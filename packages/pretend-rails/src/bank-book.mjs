import { createHash } from 'node:crypto';
import { comesBack } from './comes-back.mjs';
import { incomingBook } from './incoming.mjs';
import { wordBook, wordFor } from './partner-words.mjs';
import { fits } from './connect/code.mjs';
import { RUPIAH_PER_DOLLAR, isClosed, readShopCode, sampleCodes, shopOf } from './shops.mjs';
import { rateBook } from './rates.mjs';
import { refundBook } from './refunds.mjs';
import { dateOf, dayOf, rupiahBook } from './rupiah.mjs';
import { tillBook } from './tills.mjs';
// Synthetic directory. Only these non-routable fixtures can acquire a beneficiary
// token. No submitted name, routing code or account number is written to the book.
const directory = [
  ['de', 'DE', 'Test House', '', 'DE09000000000000000001', 'EUR', 90n],
  ['gb', 'GB', 'Test Cottage', '000000', '00000001', 'GBP', 80n],
  ['gb_second', 'GB', 'Test Cottage', '000000', '00000003', 'GBP', 80n],
  ['us', 'US', 'Test Apartment', '000000000', '0000000001', 'USD', 100n],
  ['id', 'ID', 'Test Villa', '000', '0000000001', 'IDR', RUPIAH_PER_DOLLAR],
  ['au', 'AU', 'Test Beach House', '000000', '000000001', 'AUD', 150n],
  ['ch', 'CH', 'Test Chalet', '', 'CH0900000000000000001', 'CHF', 80n],
  ['returned', 'GB', 'Test Return', '000000', '00000002', 'GBP', 80n],
  ['stopped', 'US', 'Test Stop', '000000000', '0000000002', 'USD', 100n],
].map(([token, country, name, bank, account, currency, perDollar]) => ({ token, country, name, bank, account, currency, perDollar }));
const text = (s) => (typeof s === 'string' && s.length <= 90 ? s : '');
const tidy = (s) => text(s).replace(/[ -]/g, '').toUpperCase();
const normal = (s) => text(s).trim().replace(/ +/g, ' ').toUpperCase();
const valid = (s) => typeof s === 'string' && /^[a-z0-9_-]{1,96}$/.test(s);
function verify(q) {
  const row = directory.find(
    (x) => x.country === q.country && typeof q.bank === 'string' && x.bank === tidy(q.bank) && x.account === tidy(q.account),
  );
  if (!row) return { match: 'unknown' };
  if (normal(q.name) !== normal(row.name)) return { match: 'different' };
  return { match: 'exact', token: row.token, name: row.name, country: row.country, tail: row.account.slice(-4), currency: row.currency };
}
function quote(target, { token, minor }) {
  if (!target || typeof minor !== 'string' || !/^[1-9][0-9]{0,11}$/.test(minor)) return null;
  // TEST units per USD. Always round the cost up to a whole cent, once.
  const cents = (BigInt(minor) * 100n + target.perDollar - 1n) / target.perDollar;
  if (cents > 999999999999n) return null;
  return { token, minor, currency: target.currency, debit: String(cents), fee: '0', simulated: true };
}
const DAY = 86400000;
/** The number of a paid payment in the national network, as the shop's own phone shows it. */
const receiptOf = (ref) =>
  String(BigInt('0x' + createHash('sha256').update(ref).digest('hex').slice(0, 12)) % 10n ** 12n).padStart(12, '0');
/** `wallet`: the address this partner takes dollars at. Without one it takes none from a wallet. `slow`: how long a payment to a shop takes. */
export function bankBook(db, clock, wallet, slow = () => ({ takes: 0, doubt: 20_000 })) {
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS cancelled(ref TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY,ref TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS orders(ref TEXT PRIMARY KEY,terms TEXT NOT NULL,started INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS journal(seq INTEGER PRIMARY KEY,ref TEXT NOT NULL,at INTEGER NOT NULL,state TEXT NOT NULL,UNIQUE(ref,state));`);
  const incoming = incomingBook(db);
  const tills = tillBook(db);
  const rupiah = rupiahBook(db, clock);
  const refunds = refundBook(db, clock);
  const words = wordBook(db);
  const rates = rateBook(db);
  const takesBack = comesBack(db, clock);
  /** Its word on a payment whose dollars wait for it: made, or sure never to be. Until then it says none. */
  const withWord = (said) => {
    const payment = said && words.of(said.ref);
    if (!payment || !['arrived', 'stopped', 'returned', 'cancelled'].includes(said.state)) return said;
    return { ...said, sign: wordFor(payment, said.state === 'arrived') };
  };
  /** What it promises about our numbers: under one that it has had, nothing moves a second time, however much later it comes. */
  const promise = () => ({ numbers: 'ever', day: dateOf(dayOf(clock())) });
  const atTill = (token) => shopOf(token) ?? tills.of(token);
  const targetOf = (token) => {
    const target = directory.find((x) => x.token === token) ?? atTill(token);
    return target?.currency === 'IDR' ? { ...target, perDollar: rates.perDollar() } : target;
  };
  /** What a payment costs that comes now: a price this partner has said holds, and so does one from before its rate could move. */
  const costs = (q) => {
    const target = targetOf(q.token);
    const now = quote(target, q);
    if (!now || now.debit === q.debit || target.currency !== 'IDR') return now;
    const first = quote({ ...target, perDollar: RUPIAH_PER_DOLLAR }, q);
    return rates.holds(q) || first?.debit === q.debit ? { ...now, debit: q.debit } : now;
  };
  const readCode = (code) => readShopCode(code) ?? tills.read(code);
  const read = db.prepare('SELECT terms,started FROM orders WHERE ref=?');
  const cancelled = db.prepare('SELECT 1 FROM cancelled WHERE ref=?');
  const payerOf = db.prepare('SELECT ref FROM codes WHERE code=?');
  const append = db.prepare('INSERT OR IGNORE INTO journal(ref,at,state) VALUES(?,?,?)');
  const history = db.prepare('SELECT state,at FROM journal WHERE ref=? ORDER BY seq');
  const atomic = (run) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = run();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  function lookup(ref) {
    if (!valid(ref)) return null;
    const row = read.get(ref);
    if (!row) return { state: cancelled.get(ref) ? 'cancelled' : 'missing', ref };
    const terms = JSON.parse(row.terms);
    const now = clock();
    const due = (delay, state) => {
      if (now >= row.started + delay) append.run(ref, row.started + delay, state);
    };
    if (atTill(terms.token)) {
      // A shop has its money while the customer stands there. A bill that somebody else has paid isn't paid again.
      const payer = payerOf.get(terms.code)?.ref ?? ref;
      if (isClosed(terms.token) || payer !== ref || terms.short || terms.late) due(0, 'stopped');
      else {
        due(0, 'on_way');
        due(terms.takes ?? 0, 'arrived');
        takesBack(ref);
      }
    } else if (terms.token === 'stopped') due(10000, 'stopped');
    else {
      due(10000, 'on_way');
      due(30000, 'arrived');
      if (terms.token === 'returned') due(3 * DAY, 'returned');
    }
    const events = history.all(ref);
    const { state } = events.at(-1);
    // How it proves that it paid: whoever asks hears it from this partner itself, with the number that the shop has too.
    const proof = atTill(terms.token) && state === 'arrived' ? { proof: { by: 'answer', receipt: receiptOf(ref) } } : {};
    return { ...terms, ref, state, events, ...proof };
  }
  function request(q) {
    if (q?.op === 'status') return incoming.status();
    if (q?.op === 'assign') return atomic(() => incoming.assign(q.owner));
    if (q?.op === 'arrivals') return atomic(() => incoming.read(q));
    if (q?.op === 'directory')
      return { accounts: directory.map(({ country, name, account, bank, currency }) => ({ country, name, account, bank, currency })) };
    if (q?.op === 'verify') return verify(q);
    if (q?.op === 'shops') return { codes: sampleCodes() };
    if (q?.op === 'shop') {
      const shop = readCode(q.code);
      return shop ? { match: 'exact', ...shop, taken: Boolean(payerOf.get(q.code)) } : { match: 'unknown' };
    }
    if (q?.op === 'rupiah') return atomic(() => rupiah.status());
    if (q?.op === 'rate') return atomic(() => rates.hear(q.market));
    if (q?.op === 'days') return atomic(() => (takesBack(), rupiah.days()));
    if (q?.op === 'daybook') return atomic(() => (takesBack(), rupiah.daybook(q)));
    // Asked before the customer's dollars move. What is short here is never sent.
    if (q?.op === 'hold') {
      const shop = valid(q.ref) ? readCode(q.code) : null;
      if (!shop || typeof q.minor !== 'string' || !/^[1-9]\d{0,11}$/.test(q.minor) || !fits(shop, q.minor)) return null;
      return atomic(() => {
        const said = rupiah.hold(q.ref, q.minor);
        return said && { ...said, doubtMs: String(slow().doubt) };
      });
    }
    if (q?.op === 'release' && valid(q.ref))
      return atomic(() => {
        rupiah.release(q.ref);
        return rupiah.status();
      });
    if (q?.op === 'claim') return atomic(() => tills.claim(q));
    if (q?.op === 'refund_lookup' && valid(q.ref)) {
      const said = refunds.told(q.ref);
      return said.state === 'missing' ? { ...said, ...promise() } : said;
    }
    // The shop that got the rupiah gives them back, all or a part.
    if (q?.op === 'refund') {
      if (!valid(q.ref) || !valid(q.of) || typeof q.owner !== 'string' || typeof q.minor !== 'string' || !/^[1-9]\d{0,11}$/.test(q.minor))
        return null;
      return atomic(() => {
        const paid = lookup(q.of);
        const got = paid.state === 'arrived' && tills.ownerOf(paid.token) === q.owner ? paid.minor : null;
        const said = refunds.give(q, got);
        if (said.state === 'done') rupiah.back(q.ref, q.minor);
        return said;
      });
    }
    // Its part of the dollars goes back: for rupiah that the shop gave back, because the guest had paid another way too, or because the transfer came back.
    if (q?.op === 'dollars') {
      if (!valid(q.ref) || !valid(q.of) || !wallet) return null;
      return atomic(() => {
        const paid = lookup(q.of);
        const gave = refunds.told(q.ref);
        const gone = paid?.state === 'arrived' && (q.elsewhere === true || (gave.state === 'done' && gave.of === q.of));
        // A transfer that the other bank sent back.
        if (!gone && paid?.state !== 'returned') return null;
        return words.back(q, { from: wallet, got: BigInt(paid.debit) * 10_000n, now: Math.floor(clock() / 1000) });
      });
    }
    if (q?.op === 'bill') return atomic(() => tills.write(q));
    if (q?.op === 'close') return atomic(() => tills.close(q, (code) => payerOf.get(code)));
    if (q?.op === 'received')
      return atomic(() =>
        tills.received(q, (code) => {
          const ref = payerOf.get(code)?.ref;
          const at = ref && lookup(ref).events?.find((one) => one.state === 'arrived')?.at;
          return at ? { ref, at } : null;
        }),
      );
    if (q?.op === 'quote') {
      const target = targetOf(q.token);
      const price = quote(target, q);
      if (!price || !target) return null;
      if (target.currency === 'IDR') rates.said(price);
      const said = { ...price, perDollar: String(target.perDollar), ...(wallet ? { wallet } : {}) };
      // `margin`: whether this partner lets us keep a part of what a guest pays. One that says nothing doesn't.
      return atTill(q.token) ? atomic(() => ({ ...said, enough: rupiah.enough(q.minor), margin: 'allowed' })) : said;
    }
    if (q?.op === 'lookup')
      return atomic(() => {
        const order = lookup(q.ref);
        // How many payments this book has: one that was put back from an older copy has fewer, and then nothing is sent to it again.
        const orders = String(db.prepare('SELECT count(*) AS n FROM orders').get().n);
        return order && { ...withWord(order), ...incoming.status(), ...promise(), orders };
      });
    // Serialize a cancellation with even a late submission of the same reference.
    if (q?.op === 'cancel' && valid(q.ref))
      return atomic(() => {
        if (q.bookId !== undefined && q.bookId !== incoming.status().bookId) return null;
        if (q.payment !== undefined && !words.note(q.ref, q.payment)) return { state: 'conflict', ref: q.ref };
        if (!read.get(q.ref)) {
          db.prepare('INSERT OR IGNORE INTO cancelled VALUES(?)').run(q.ref);
          rupiah.release(q.ref);
        }
        return withWord(lookup(q.ref));
      });
    if (q?.op === 'statement')
      return atomic(() => ({
        transfers: db
          .prepare('SELECT ref FROM orders ORDER BY rowid')
          .all()
          .map((x) => lookup(x.ref)),
      }));
    if (q?.op !== 'submit' || !valid(q.ref)) return null;
    const terms = costs(q);
    if (terms && q.reference !== undefined) {
      if (typeof q.reference !== 'string' || !/^[A-Z0-9][A-Z0-9_./-]{0,47}$/.test(q.reference)) return null;
      terms.reference = q.reference;
    }
    const shop = terms && atTill(terms.token) ? readCode(q.code) : null;
    if (shop || (terms && atTill(terms.token))) {
      // The code says who is paid and how much. Nobody who passes it on can change either.
      if (shop?.token !== terms.token || !fits(shop, terms.minor)) return null;
      terms.code = q.code;
    } else if (q.code !== undefined) return null;
    if (!terms || terms.currency !== q.currency || terms.debit !== q.debit || terms.fee !== q.fee) return null;
    return atomic(() => {
      if (q.bookId !== undefined && q.bookId !== incoming.status().bookId) return null;
      if (q.payment !== undefined && (!wallet || !words.note(q.ref, q.payment))) return { state: 'conflict', ref: q.ref };
      // Paid this late, its word might not reach the network before the dollars go back, so it never pays.
      if (q.payment !== undefined && !read.get(q.ref) && !(clock() < Date.parse(q.payment.before))) {
        db.prepare('INSERT OR IGNORE INTO cancelled VALUES(?)').run(q.ref);
        rupiah.release(q.ref);
      }
      if (cancelled.get(q.ref)) return withWord(lookup(q.ref));
      const existing = read.get(q.ref);
      if (existing) {
        const { short: _, late: __, takes: ___, ...was } = JSON.parse(existing.terms);
        if (JSON.stringify(was) !== JSON.stringify(terms)) return { state: 'conflict', ref: q.ref };
      } else {
        const now = clock();
        // The shop called the code off while this payment was on its way.
        if (shop?.closed) terms.late = true;
        if (shop && slow().takes) terms.takes = slow().takes;
        const pays = shop && !shop.closed && !isClosed(shop.token) && !(shop.once && payerOf.get(q.code));
        if (pays && !rupiah.pay(q.ref, terms.minor, now)) terms.short = true;
        if (!pays) rupiah.release(q.ref);
        db.prepare('INSERT INTO orders VALUES(?,?,?)').run(q.ref, JSON.stringify(terms), now);
        append.run(q.ref, now, 'accepted');
        if (shop?.once && pays && !terms.short) db.prepare('INSERT INTO codes VALUES(?,?)').run(q.code, q.ref);
      }
      return withWord(lookup(q.ref));
    });
  }
  return { request, leave: (minor) => atomic(() => rupiah.leave(minor)), incoming: (q) => atomic(() => incoming.recordIncoming(q)) };
}
