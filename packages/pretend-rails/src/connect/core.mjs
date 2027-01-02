/** The part that every partner connection shares: it answers svc-bank's questions (`crates/svc-bank/src/automations/bank/`) and keeps the rules about
 * money. What a partner's own interface looks like lies in `formats/`, one small file each, and that is all a new partner needs.
 *
 * - A payment is written down here, with its number, its day and its terms, before anything is sent. After a crash it is found as "sent, unknown".
 * - It is sent once. Whatever happens afterwards, it is only asked for. So svc-bank may ask a hundred times, and a partner that knows a number only for
 *   a day pays it once all the same.
 * - No answer is never a no. Only the partner's own word ends a payment.
 * - What the partner has less of than our lines say becomes a line of its own, `unexplained`, and rings in svc-bank.
 * - If it charges more than it said, nothing more is paid through it until somebody has looked.
 *
 * A format gives:
 * - `unit`, `places`: what our balance with it is kept in, and with how many places. `IDR` and 0, or dollars.
 * - `price(minor)`: `{ units, perDollar }`, what so many rupiah cost there with every fee, and whole rupiah for a dollar without them.
 * - `shop(code)`: `{ name, minor }` as the partner reads it, or null. `minor` null: the code names no amount.
 * - `pay(order)`, `ask(order)`: `{ state, units?, theirs?, receipt? }`. `state`: `paid`, `under_way`, `failed`, `back`, `refused` (nothing was taken),
 *   `missing` (only `ask`). They throw `Unknown` when nobody can say.
 * - `balance()` in units, `added(since)`: `[{ ref, units, at }]` that came into it.
 * - `heard({ headers, raw })`: the number that a signed call is about, or null. Its word is never taken: the partner is asked.
 * - `till`: only from a partner that has shops of ours too, see `tills.mjs`.
 * - `facts`: `doubtMs`, `margin`, `lateMs` (a question to it that got lost can't arrive any more after so long; blank: never a no by itself), `shopSees` (the shop has the number of `receipt` too), `guest` (see `formats/from-guest.mjs`).
 */
import { randomUUID } from 'node:crypto';
import { fits, readCode } from './code.mjs';
import { Unknown } from './line.mjs';
import { tillBook } from './tills.mjs';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** The partner lives in Jakarta. */
const JAKARTA = 7 * 60 * MINUTE;
/** What was set aside for a guest at the till is free again after this. */
const KEEPS = 3 * MINUTE;
/** A price that was said holds for so long. */
const PRICE = 5 * MINUTE;
/** Below so many rupiah somebody has to fill it up. */
const LOW = 10_000_000n;
/** svc-bank waits two seconds. A payment that takes longer is under way, and goes on here. */
const ANSWERS = 1_200;
/** It may cost so many hundredths of a percent more than it said, and a cent for rounding. */
const SLACK_BP = 50n;
/** After so long somebody at svc-bank hears that a refund has no answer. */
const WAITS = 60 * MINUTE;
const PAGE = 200;
const dayOf = (at) => Math.floor((at + JAKARTA) / DAY);
const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const isRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,64}$/.test(ref);
const isWallet = (text) => typeof text === 'string' && /^0x[0-9a-f]{40}$/.test(text);
const isMinor = (minor) => typeof minor === 'string' && /^[1-9]\d{0,11}$/.test(minor);
/** Ours for what the partner said. Nobody hears "on its way": from there svc-bank takes no "stopped", and a partner can still refuse. */
const SAYS = new Map([
  ['sending', 'accepted'],
  ['unknown', 'accepted'],
  ['under_way', 'accepted'],
  ['paid', 'arrived'],
  ['failed', 'stopped'],
  ['refused', 'stopped'],
  ['back', 'returned'],
  ['returning', 'returning'],
  ['kept', 'kept'],
]);
const OPEN = ['sending', 'unknown', 'under_way', 'returning'];

/** @param {{ db: import('node:sqlite').DatabaseSync, format: object, clock: () => number, samples?: () => object[] }} with_ */
export function connection({ db, format, clock, samples = () => null }) {
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS book(id INTEGER PRIMARY KEY CHECK(id=1),book TEXT NOT NULL,began INTEGER,units TEXT,halted TEXT);
 CREATE TABLE IF NOT EXISTS shops(token TEXT PRIMARY KEY,number TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS prices(token TEXT NOT NULL,minor TEXT NOT NULL,debit TEXT NOT NULL,units TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(token,minor,debit));
 CREATE TABLE IF NOT EXISTS holds(ref TEXT PRIMARY KEY,code TEXT NOT NULL,minor TEXT NOT NULL,units TEXT NOT NULL,until INTEGER NOT NULL,pays TEXT);
 CREATE TABLE IF NOT EXISTS orders(n INTEGER PRIMARY KEY,ref TEXT NOT NULL UNIQUE,terms TEXT NOT NULL,code TEXT NOT NULL,day TEXT NOT NULL,at INTEGER NOT NULL,
  quoted TEXT NOT NULL,state TEXT NOT NULL,units TEXT,theirs TEXT,receipt TEXT,back_by INTEGER,came TEXT);
 CREATE TABLE IF NOT EXISTS events(ref TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,UNIQUE(ref,state));
 CREATE TABLE IF NOT EXISTS cancelled(ref TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS lines(seq INTEGER PRIMARY KEY,ref TEXT NOT NULL,kind TEXT NOT NULL,minor TEXT NOT NULL,moved TEXT NOT NULL,at INTEGER NOT NULL,UNIQUE(ref,kind));`);
  db.prepare('INSERT OR IGNORE INTO book(id,book) VALUES(1,?)').run(randomUUID());
  // Whatever was being sent when this stopped may have got there.
  db.exec("UPDATE orders SET state='unknown' WHERE state='sending'");
  const book = db.prepare('SELECT book,began,units,halted FROM book WHERE id=1');
  const order = db.prepare('SELECT * FROM orders WHERE ref=?');
  const held = db.prepare('SELECT code,minor,units,until,pays FROM holds WHERE ref=?');
  const drop = db.prepare('DELETE FROM holds WHERE ref=?');
  const gone = db.prepare('SELECT 1 FROM cancelled WHERE ref=?');
  const said = db.prepare('SELECT units FROM prices WHERE token=? AND minor=? AND debit=? AND at>?');
  const writeLine = db.prepare('INSERT OR IGNORE INTO lines(ref,kind,minor,moved,at) VALUES(?,?,?,?,?)');
  const note = db.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?)');
  const open = db.prepare(`SELECT ref FROM orders WHERE state IN (${OPEN.map(() => '?').join()})`);
  const sum = (rows, name) => rows.reduce((all, row) => all + BigInt(row[name]), 0n);
  const all = (sql, ...with_) => db.prepare(sql).all(...with_);
  const atomic = (run) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = run();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  const today = () => dateOf(dayOf(clock()));
  const isRupiah = format.unit === 'IDR';
  /** The guest's own dollars go straight to the partner, and nothing of ours lies there. */
  const isGuests = format.facts.guest === true;
  const cent = isRupiah ? 0n : 10n ** BigInt(format.places - 2);
  /** Counts every change to a payment, so a balance that was asked for before one is never read with what came after it. */
  let changes = 0;
  const running = new Map();

  /** What the partner has for us now, and nothing changed here while it said so. */
  async function balance() {
    for (let n = 0; n < 20; n++) {
      const before = changes;
      const units = await format.balance();
      if (before === changes) return units;
    }
    throw new Unknown('its balance never stood still');
  }
  /** Set aside for others: for guests at a till, and for payments that it may not have taken from our balance yet. */
  const aside = (except) =>
    sum(all('SELECT units FROM holds WHERE until>? AND ref<>?', clock(), except), 'units') +
    sum(all("SELECT quoted AS units FROM orders WHERE state IN ('sending','unknown') AND ref<>?", except), 'units');
  const inRupiah = (units, perDollar) => (isRupiah ? units : (units * BigInt(perDollar)) / 10n ** BigInt(format.places));
  async function lies(except = '', rate = undefined) {
    // Nothing of ours lies there, and that is said. It isn't zero.
    if (isGuests) return { free: null, said: { from: 'guest' } };
    const [units, { perDollar }] = await Promise.all([balance(), isRupiah || rate ? { perDollar: rate ?? '1' } : format.price('50000')]);
    const free = units - aside(except);
    const rupiah = inRupiah(free, perDollar);
    return {
      free,
      said: {
        balance: String(inRupiah(units, perDollar)),
        free: String(rupiah),
        low: rupiah < LOW,
        ...(isRupiah ? {} : { float: { unit: format.unit, places: format.places, balance: String(units) } }),
      },
    };
  }
  async function quote({ token, minor }) {
    if (!isMinor(minor) || !db.prepare('SELECT 1 FROM shops WHERE token=?').get(String(token))) return null;
    const { units, perDollar } = await format.price(minor);
    const debit = String(isRupiah ? (BigInt(minor) * 100n + BigInt(perDollar) - 1n) / BigInt(perDollar) : (units + cent - 1n) / cent);
    db.prepare('INSERT INTO prices VALUES(?,?,?,?,?) ON CONFLICT(token,minor,debit) DO UPDATE SET units=excluded.units,at=excluded.at').run(
      token,
      minor,
      debit,
      String(units),
      clock(),
    );
    return { units, debit, perDollar };
  }
  const head = () => ({
    bookId: book.get().book,
    headSeq: '0',
    // To svc-bank a number is good for ever, also where the partner knows it only for a day: it is never sent there twice.
    numbers: 'ever',
    day: today(),
    orders: String(db.prepare('SELECT count(*) AS n FROM orders').get().n),
  });
  function view(ref) {
    const row = order.get(ref);
    if (!row) return { ref, state: gone.get(ref) ? 'cancelled' : 'missing' };
    const state = SAYS.get(row.state);
    return {
      ...JSON.parse(row.terms),
      ref,
      state,
      events: all('SELECT state,at FROM events WHERE ref=? ORDER BY at,rowid', ref),
      ...(row.units !== null && !isRupiah ? { cost: row.units } : {}),
      ...(state === 'arrived'
        ? { proof: { by: 'answer', receipt: row.receipt ?? row.theirs, shopSees: format.facts.shopSees === true } }
        : {}),
      // Until when a guest's dollars are back, and then the transaction that brought them.
      ...(state === 'returning' && row.back_by !== null ? { backByMs: String(BigInt(row.back_by) * 1000n) } : {}),
      ...(state === 'returned' && row.came !== null ? { came: row.came } : {}),
    };
  }
  /** Our shops' refunds, where the partner has any. */
  let refunds = { settle: async () => {}, isOpen: () => false };
  /** Of a payment that came back: what its shop had given back of it doesn't come a second time. So the line waits until every refund of it is known. */
  function closes(ref) {
    const row = order.get(ref);
    if (row?.state !== 'back' || refunds.isOpen(ref)) return;
    const before = format.till
      ? all("SELECT l.minor,l.moved FROM lines l JOIN refunds r ON r.ref=l.ref WHERE r.paid=? AND l.kind='refund'", ref)
      : [];
    const rest = (whole, name) => String(BigInt(whole) - sum(before, name));
    writeLine.run(ref, 'returned', rest(JSON.parse(row.terms).minor, 'minor'), rest(row.units, 'moved'), clock());
  }
  /** What the partner said about a payment. What is paid stays paid until it says that it came back. */
  const learn = (ref, { state: word, units, theirs, receipt, backBy, came }) =>
    atomic(() => {
      const row = order.get(ref);
      const wasPaid = ['paid', 'back'].includes(row.state);
      // Some partners have one word for "never paid" and "paid and came back". What was paid before is the second. The day's file checks it.
      const state = wasPaid && word === 'failed' ? 'back' : word;
      if (state === 'missing' || (wasPaid && !['paid', 'back'].includes(state)) || (row.state === 'back' && state === 'paid')) return;
      changes += 1;
      const cost = units === undefined ? row.units : String(units);
      db.prepare(
        'UPDATE orders SET state=?,units=?,theirs=coalesce(?,theirs),receipt=coalesce(?,receipt),back_by=coalesce(?,back_by),came=coalesce(?,came) WHERE ref=?',
      ).run(state, cost, theirs ?? null, receipt ?? null, backBy ?? null, came ?? null, ref);
      if (state !== 'unknown') drop.run(ref);
      note.run(ref, SAYS.get(state), clock());
      const { minor } = JSON.parse(row.terms);
      // Once it is settled, and never before: until then a figure could still change.
      // `taken`: the guest's dollars, for a shop that was never paid.
      const kind = { paid: 'paid', back: 'paid', returning: 'taken', kept: 'kept' }[state];
      const isNew = !db.prepare("SELECT 1 FROM lines WHERE ref=? AND kind IN ('paid','taken','kept')").get(ref);
      if (kind && isNew) writeLine.run(ref, isGuests && state === 'back' ? 'taken' : kind, `-${minor}`, String(-BigInt(cost)), clock());
      closes(ref);
      const [is, quoted] = [BigInt(cost ?? 0), BigInt(row.quoted)];
      if (is > quoted + cent + (quoted * SLACK_BP) / 10_000n)
        db.prepare('UPDATE book SET halted=coalesce(halted,?) WHERE id=1').run(`${ref} cost ${is}, and its price was ${quoted}`);
    });
  /** Asks the partner. Without an answer everything stays as it is. It doesn't have it: that is a no only once nothing sent can still get there, and
   * only where the partner has said in writing how long that takes. */
  async function refresh(ref) {
    const row = order.get(ref);
    if (!row || ['failed', 'refused', 'kept'].includes(row.state) || running.has(ref)) return;
    try {
      const about = { ref, n: row.n, day: row.day, at: row.at, code: row.code, ...JSON.parse(row.terms), theirs: row.theirs };
      const word = await format.ask(about);
      const { lateMs } = format.facts;
      const never = word.state === 'missing' && row.state === 'unknown' && lateMs !== undefined && clock() - row.at > lateMs;
      learn(ref, never ? { state: 'refused' } : word);
      if (order.get(ref).state === 'back') await refunds.settle(ref);
    } catch (err) {
      if (!(err instanceof Unknown)) throw err;
    }
  }
  /** A guest's dollars can be there, and the shop be paid, before anybody handed that payment over to us. */
  async function unsaid(code) {
    if (isGuests)
      for (const { ref } of all('SELECT ref FROM holds WHERE code=?', code))
        if (!order.get(ref) && (await format.ask({ ref })).state === 'paid') return ref;
    return undefined;
  }
  async function lookup(ref) {
    await refresh(ref);
    return { ...view(ref), ...head() };
  }
  function send(q) {
    const { ref, token, code } = q;
    const shop = readCode(code);
    const terms = { token, minor: q.minor, currency: 'IDR', debit: q.debit, fee: '0' };
    const number = db.prepare('SELECT number FROM shops WHERE token=?').get(String(token))?.number;
    // The code says who is paid and how much. Nobody who passes it on can change either.
    if (!shop || shop.number !== number || !isMinor(q.minor) || !fits(shop, q.minor) || q.currency !== 'IDR' || q.fee !== '0') return null;
    const was = order.get(ref);
    if (was) return was.terms === JSON.stringify(terms) ? {} : { conflict: true };
    if (gone.get(ref)) return {};
    const price = said.get(token, q.minor, String(q.debit), clock() - PRICE);
    // Without an address that was given for this very payment, no dollars of a guest went anywhere.
    if (isGuests && (held.get(ref)?.code !== code || held.get(ref).minor !== q.minor || typeof q.payment !== 'string')) return null;
    const units = held.get(ref)?.units ?? price?.units;
    if (!price || book.get().halted) return null;
    atomic(() => {
      db.prepare('INSERT INTO orders(ref,terms,code,day,at,quoted,state) VALUES(?,?,?,?,?,?,?)').run(
        ref,
        JSON.stringify(terms),
        code,
        today(),
        clock(),
        units,
        'sending',
      );
      note.run(ref, 'accepted', clock());
      changes += 1;
    });
    const row = order.get(ref);
    const paying = (async () => {
      try {
        const payment = q.payment === undefined ? {} : { payment: q.payment };
        learn(ref, await format.pay({ ref, n: row.n, day: row.day, at: row.at, code, units: BigInt(units), ...terms, ...payment }));
      } catch (err) {
        // Also when something here is wrong: it may have been sent.
        learn(ref, { state: 'unknown' });
        if (!(err instanceof Unknown)) throw err;
      }
    })().finally(() => running.delete(ref));
    running.set(ref, paying);
    return { paying };
  }
  /** Beside the partner's own balance: what came in, and what nobody can explain. Only while no payment and no refund is open, or it would look like a loss
   * or a gain. A refund holds it up for `WAITS` and no longer: one that never gets its answer would hide everything else that is off. */
  async function compare() {
    if (isGuests) {
      for (const { ref } of open.all(...OPEN)) await refresh(ref);
      return;
    }
    for (const { ref } of open.all(...OPEN)) await refresh(ref);
    await refunds.settle();
    if (book.get().units === null) return;
    const before = changes;
    const [came, units] = [await format.added(book.get().began), await format.balance()];
    if (before !== changes || open.all(...OPEN).length > 0 || refunds.isOpen(undefined, clock() - WAITS)) return;
    const { perDollar } = isRupiah ? { perDollar: '1' } : await format.price('50000');
    atomic(() => {
      const write = (ref, kind, moved) =>
        writeLine.run(ref, kind, String(inRupiah(moved, perDollar) || (moved < 0n ? -1n : 1n)), String(moved), clock());
      for (const one of came) write(one.ref, 'filled', one.units);
      const off = units - BigInt(book.get().units) - sum(all('SELECT moved FROM lines'), 'moved');
      if (off !== 0n) write(`unexplained-${db.prepare('SELECT count(*) AS n FROM lines').get().n}`, 'unexplained', off);
    });
  }
  /** Our lines begin with what lay there when this connection first looked. */
  async function begin() {
    if (book.get().units !== null) return;
    const at = clock();
    const units = isGuests ? 0n : await balance();
    db.prepare('UPDATE book SET units=?,began=? WHERE id=1 AND units IS NULL').run(String(units), at);
  }
  function daybook({ day, after }) {
    const n = Date.parse(`${day}T00:00:00Z`) / DAY;
    if (!Number.isInteger(n) || !/^\d{1,15}$/.test(after)) return null;
    const [from, until, now] = [n * DAY - JAKARTA, (n + 1) * DAY - JAKARTA, clock()];
    const began = BigInt(book.get().units);
    const upTo = (at) => String(began + sum(all('SELECT moved FROM lines WHERE at<?', at), 'moved'));
    const found = all(
      'SELECT seq,ref,kind,minor,moved,at FROM lines WHERE at>=? AND at<? AND seq>? ORDER BY seq LIMIT ?',
      from,
      until,
      Number(after),
      PAGE + 1,
    );
    return {
      day,
      ended: now >= until,
      sinceMs: String(from),
      untilMs: String(until),
      nowMs: String(now),
      opening: upTo(from),
      closing: upTo(until),
      more: found.length > PAGE,
      ...(isRupiah ? {} : { unit: format.unit, places: format.places }),
      lines: found.slice(0, PAGE).map(({ seq, ref, kind, minor, moved, at }) => ({
        seq: String(seq),
        ref,
        kind,
        minor,
        ...(isRupiah ? {} : { moved }),
        atMs: String(at),
      })),
    };
  }
  const answers = {
    status: () => ({ bookId: head().bookId, headSeq: '0', halted: book.get().halted }),
    /** svc-bank asks before each payment whether its partner is there. This one pays shops, and no bank accounts. */
    directory: () => ({ accounts: [] }),
    shops: () => ({ codes: samples() }),
    async shop({ code }) {
      const read = readCode(code);
      const theirs = read && (await format.shop(code));
      // What the code says and what the partner reads in it have to be the same bill.
      if (!theirs || (theirs.minor !== null && theirs.minor !== read.minor)) return { match: 'unknown' };
      const token = `shop_${read.number.toLowerCase()}`;
      db.prepare('INSERT OR IGNORE INTO shops VALUES(?,?)').run(token, read.number);
      const paid =
        read.once &&
        db.prepare("SELECT 1 FROM orders WHERE code=? AND state NOT IN ('failed','refused','back','returning','kept')").get(code);
      return { match: 'exact', token, ...read, name: theirs.name, taken: Boolean(paid), closed: false };
    },
    async quote(q) {
      const price = await quote(q);
      if (!price) return null;
      const { free } = await lies('', price.perDollar);
      return {
        token: q.token,
        minor: q.minor,
        currency: 'IDR',
        debit: price.debit,
        fee: '0',
        simulated: true,
        perDollar: price.perDollar,
        enough: !book.get().halted && (isGuests || free >= price.units),
        ...(isGuests ? { from: 'guest' } : {}),
        ...(format.facts.margin ? { margin: format.facts.margin } : {}),
      };
    },
    async rupiah() {
      await begin();
      return (await lies()).said;
    },
    /** The market's rate, which svc-bank tells. This partner has its own. */
    rate: async () => ({ perDollar: (await format.price('50000')).perDollar }),
    async hold({ ref, code, minor, guest, from }) {
      const shop = readCode(code);
      const token = shop && db.prepare('SELECT token FROM shops WHERE number=?').get(shop.number)?.token;
      if (!isRef(ref) || !token || !isMinor(minor) || !fits(shop, minor)) return null;
      await begin();
      const was = held.get(ref);
      if (was && (was.minor !== minor || was.code !== code)) return null;
      if (isGuests) {
        if (order.get(ref) || gone.get(ref) || book.get().halted) return { state: 'short', from: 'guest' };
        // The address is for one wallet, and what doesn't fit goes back there.
        if (!isWallet(from)) return null;
        const price = await quote({ token, minor });
        if (!price) return { state: 'short', from: 'guest' };
        // The guest reads whole cents and pays exactly that.
        const exact = BigInt(price.debit) * cent;
        const ready = await format.ready({ ref, guest, from, code, minor, units: exact });
        // It doesn't know this guest, or doesn't pay this code. Nothing has moved.
        if (ready.no) return { state: ready.no === 'guest' ? 'guest_unknown' : 'short', from: 'guest' };
        if (ready.units !== exact) return { state: 'short', from: 'guest' };
        const { to, chainId, token: dollars, signature } = ready;
        const pays = {
          ...{ from, to, unit: format.unit, places: format.places, units: String(ready.units), untilMs: String(ready.until * 1000) },
          ...{ chainId, token: dollars, signature },
        };
        db.prepare('INSERT INTO holds VALUES(?,?,?,?,?,?) ON CONFLICT(ref) DO UPDATE SET until=excluded.until').run(
          ...[ref, code, minor, pays.units, ready.until * 1000, JSON.stringify(pays)],
        );
        return { state: 'held', from: 'guest', pays, doubtMs: String(format.facts.doubtMs) };
      }
      const { units } = order.get(ref) ? { units: 0n } : was ? { units: BigInt(was.units) } : await quote({ token, minor });
      const { free, said: lying } = await lies(ref);
      // From here to the end nothing waits, so nobody else can take the same.
      const isHeld = !book.get().halted && (order.get(ref) !== undefined || free >= units);
      if (isHeld && !order.get(ref))
        db.prepare(
          'INSERT INTO holds(ref,code,minor,units,until) VALUES(?,?,?,?,?) ON CONFLICT(ref) DO UPDATE SET until=excluded.until',
        ).run(ref, code, minor, String(units), clock() + KEEPS);
      else if (!isHeld) drop.run(ref);
      return { state: isHeld ? 'held' : 'short', ...lying, doubtMs: String(format.facts.doubtMs) };
    },
    async release({ ref }) {
      drop.run(String(ref));
      return (await lies()).said;
    },
    lookup: ({ ref }) => (isRef(ref) ? lookup(ref) : null),
    /** What was never sent never will be. What was sent is only asked for: no partner here can call a payment back. */
    async cancel({ ref, bookId }) {
      if (!isRef(ref) || (bookId !== undefined && bookId !== book.get().book)) return null;
      // Its address stands open, so the partner has to close it first. If dollars have come, it is no longer ours to cancel.
      if (isGuests && !order.get(ref) && held.get(ref) && (await format.close(ref)).state !== 'failed') return null;
      if (!order.get(ref)) {
        db.prepare('INSERT OR IGNORE INTO cancelled VALUES(?)').run(ref);
        drop.run(ref);
      }
      return lookup(ref);
    },
    async submit(q) {
      if (!isRef(q.ref) || (q.bookId !== undefined && q.bookId !== book.get().book)) return null;
      const sent = send(q);
      if (!sent) return null;
      if (sent.conflict) return { ref: q.ref, state: 'conflict' };
      if (sent.paying) {
        let timer;
        const late = new Promise((done) => void (timer = setTimeout(done, ANSWERS)));
        await Promise.race([sent.paying, late]).finally(() => clearTimeout(timer));
      }
      if (!sent.paying) await refresh(q.ref);
      return view(q.ref);
    },
    async days() {
      await begin();
      await compare();
      const [first, last] = [dayOf(book.get().began), dayOf(clock())];
      return { days: Array.from({ length: Math.min(last - first + 1, 40) }, (_, n) => dateOf(last - n)).reverse() };
    },
    async daybook(q) {
      await begin();
      if (q.after === '0') await compare();
      return daybook(q);
    },
  };
  // Shops of our own, where the partner signs them up and takes back what they give back.
  if (format.till) {
    const { answers: ofTills, ...rest } = tillBook({
      ...{ db, till: format.till, clock, atomic, writeLine, today, changed: () => void (changes += 1) },
      ...{ refresh, unsaid, learned: closes, lateMs: format.facts.lateMs, isGuests, places: format.places },
    });
    refunds = rest;
    Object.assign(answers, ofTills);
  }
  return {
    /** Null: not a question that this partner can be asked. */
    request: async (q) => (Object.hasOwn(answers, q?.op) ? answers[q.op](q) : null),
    /** The partner calls. True: it was the partner, and it has been asked. */
    async called(call) {
      const ref = format.heard(call);
      if (!ref) return false;
      await refresh(ref);
      return true;
    },
  };
}
