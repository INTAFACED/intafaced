/** The rupiah that lie ready at this pretend partner. Every change is a line with the number of its payment, and the balance is their sum. Rupiah
 * are set aside for a payment before anybody's dollars move, so what runs short is said in time and never found out afterwards. */
const MINUTE = 60_000;
const DAY = 86_400_000;
/** The partner lives in Jakarta, and fills up when a bank day begins there. */
const JAKARTA = 7 * 60 * MINUTE;
export const READY = 50_000_000n;
/** From here on somebody has to send rupiah. */
export const LOW = 10_000_000n;
/** Nobody stands at a till for longer. What was set aside by then is free again. */
const KEEPS = 3 * MINUTE;
export const dayOf = (at) => Math.floor((at + JAKARTA) / DAY);
export const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const startOf = (day) => day * DAY - JAKARTA;
/** So many lines fit into one answer. */
const PAGE = 200;
/** 1 January 1970 was a Thursday. */
const isBankDay = (day) => ![0, 6].includes((day + 4) % 7);

export function rupiahBook(db, clock) {
  db.exec(`CREATE TABLE IF NOT EXISTS rupiah_lines(seq INTEGER PRIMARY KEY,ref TEXT NOT NULL,kind TEXT NOT NULL,minor INTEGER NOT NULL,at INTEGER NOT NULL,UNIQUE(ref,kind));
 CREATE TABLE IF NOT EXISTS rupiah_holds(ref TEXT PRIMARY KEY,minor TEXT NOT NULL,until INTEGER NOT NULL);`);
  const write = db.prepare('INSERT INTO rupiah_lines(ref,kind,minor,at) VALUES(?,?,?,?)');
  const sum = db.prepare('SELECT CAST(coalesce(sum(minor),0) AS TEXT) AS minor FROM rupiah_lines');
  const line = db.prepare('SELECT CAST(minor AS TEXT) AS minor FROM rupiah_lines WHERE ref=? AND kind=?');
  const held = db.prepare('SELECT minor,until FROM rupiah_holds WHERE ref=?');
  const drop = db.prepare('DELETE FROM rupiah_holds WHERE ref=?');
  const balance = () => BigInt(sum.get().minor);
  const aside = (now, except = '') =>
    db
      .prepare('SELECT minor FROM rupiah_holds WHERE until>? AND ref<>?')
      .all(now, except)
      .reduce((all, one) => all + BigInt(one.minor), 0n);
  /** Full on the first day and again on every day that banks work. On a Sunday there is what was left on Friday. */
  function fill(now) {
    const day = dayOf(now);
    const first = !db.prepare('SELECT 1 FROM rupiah_lines LIMIT 1').get();
    const has = balance();
    if ((first || isBankDay(day)) && !line.get('day-' + day, 'filled') && has < READY) write.run('day-' + day, 'filled', READY - has, now);
  }
  const status = (now) => {
    const free = balance() - aside(now);
    return { balance: String(balance()), free: String(free), low: free < LOW };
  };
  return {
    /** The same payment asked for again keeps its rupiah and takes no second ones. */
    hold(ref, minor) {
      const now = clock();
      fill(now);
      const paid = line.get(ref, 'paid');
      if (paid) return paid.minor === '-' + minor ? { state: 'held', ...status(now) } : null;
      const was = held.get(ref);
      if (was && was.minor !== minor) return null;
      if (balance() - aside(now, ref) < BigInt(minor)) {
        drop.run(ref);
        return { state: 'short', ...status(now) };
      }
      db.prepare('INSERT INTO rupiah_holds VALUES(?,?,?) ON CONFLICT(ref) DO UPDATE SET until=excluded.until').run(ref, minor, now + KEEPS);
      return { state: 'held', ...status(now) };
    },
    release: (ref) => void drop.run(ref),
    /** Takes them for good. False: there aren't enough, and nothing was taken. */
    pay(ref, minor, now) {
      fill(now);
      if (line.get(ref, 'paid')) return true;
      const enough = balance() - aside(now, ref) >= BigInt(minor);
      drop.run(ref);
      if (enough) write.run(ref, 'paid', -BigInt(minor), now);
      return enough;
    },
    /** A shop gives rupiah back, or a payment is `returned`. The same one brings them once. */
    back(ref, minor, kind = 'refund') {
      if (!line.get(ref, kind)) write.run(ref, kind, BigInt(minor), clock());
    },
    status() {
      const now = clock();
      fill(now);
      return status(now);
    },
    enough(minor) {
      const now = clock();
      fill(now);
      return balance() - aside(now) >= BigInt(minor);
    },
    /** The days that have lines, as this partner counts them. */
    days() {
      const first = db.prepare('SELECT at FROM rupiah_lines ORDER BY seq LIMIT 1').get();
      const today = dayOf(clock());
      const from = first ? dayOf(first.at) : today + 1;
      return { days: Array.from({ length: Math.min(today - from + 1, 40) }, (_, n) => dateOf(today - n)).reverse() };
    },
    /** One day's statement: what lay there when it began, every line with the number of its payment, and what lies there at its end. */
    daybook({ day, after }) {
      const n = Date.parse(day + 'T00:00:00Z') / DAY;
      if (!Number.isInteger(n) || !/^\d{1,15}$/.test(after)) return null;
      const [from, until, now] = [startOf(n), startOf(n + 1), clock()];
      const upTo = (at) => db.prepare('SELECT CAST(coalesce(sum(minor),0) AS TEXT) AS minor FROM rupiah_lines WHERE at<?').get(at).minor;
      const found = db
        .prepare(
          'SELECT seq,ref,kind,CAST(minor AS TEXT) AS minor,at FROM rupiah_lines WHERE at>=? AND at<? AND seq>? ORDER BY seq LIMIT ?',
        )
        .all(from, until, Number(after), PAGE + 1);
      const first = db.prepare('SELECT at FROM rupiah_lines ORDER BY seq LIMIT 1').get();
      return {
        ...{ day, ended: now >= until, nowMs: String(now), untilMs: String(until), sinceMs: String(Math.max(from, first?.at ?? until)) },
        ...{ opening: upTo(from), closing: upTo(until), more: found.length > PAGE },
        lines: found.slice(0, PAGE).map(({ seq, ref, kind, minor, at }) => ({ seq: String(seq), ref, kind, minor, atMs: String(at) })),
      };
    },
    /** For a rehearsal: somebody else has taken what was there, down to this much. */
    leave(minor) {
      const now = clock();
      fill(now);
      const n = db.prepare("SELECT count(*) AS n FROM rupiah_lines WHERE kind='moved'").get().n;
      if (BigInt(minor) !== balance()) write.run('moved-' + (n + 1), 'moved', BigInt(minor) - balance(), now);
    },
  };
}
