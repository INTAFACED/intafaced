/** What can go wrong at the pretend partner, called up on purpose. It lies in the partner's own file, so only whoever owns that file can do it, and no
 * message from outside can.
 *
 *   node rehearsal.mjs <book file> leave 200000      so many rupiah are left
 *   node rehearsal.mjs <book file> lose submit 2     the next two are done, and their answer never comes
 *   node rehearsal.mjs <book file> deaf submit 1     the next one never arrives
 *   node rehearsal.mjs <book file> silent 600        no answer to anything for so many seconds
 *   node rehearsal.mjs <book file> clock 3600000     the partner's clock goes on by so many milliseconds
 *   node rehearsal.mjs <book file> wrong <number> 95700   its statement has this figure for that payment, and its balance stays right
 *   node rehearsal.mjs <book file> forget           an older copy of its book was put back: it knows no payment any more
 *   node rehearsal.mjs <book file> daily            it knows a number only for a day: on the next one the same number is another payment
 *   node rehearsal.mjs <book file> quiet            it says nothing about a margin of ours, so there is none
 *   node rehearsal.mjs <book file> hides 100       its rupiah rate is so many hundredths of a percent worse than the market's, and it doesn't say so
 *   node rehearsal.mjs <book file> slow 68 150      a payment takes so many seconds, and after so many it is in doubt
 *   node rehearsal.mjs <book file> back <number>    that payment arrived, and now its rupiah come back
 *   node rehearsal.mjs <book file> over              all of it ends, except the clock and the rupiah */
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { rupiahBook } from './rupiah.mjs';

/** The exam measures how long this partner takes, and this is what came out. */
const DOUBT_MS = 20_000;

/** The rupiah of a payment that had arrived lie here again. What the shop has given back of it already doesn't come a second time. */
function takeBack(db, ref, now) {
  // One that knows a number only for a day has it with that day.
  const order = db
    .prepare("SELECT ref,terms FROM orders JOIN journal USING(ref) WHERE state='arrived' AND (ref=?1 OR ref LIKE ?1||'-____-__-__')")
    .get(ref);
  if (!order) throw new Error('That payment hasn’t arrived.');
  ref = order.ref;
  db.prepare("INSERT INTO journal(ref,at,state) VALUES(?,?,'returned')").run(ref, now);
  const gone = db
    .prepare('SELECT CAST(coalesce(sum(minor),0) AS TEXT) AS minor FROM refunds WHERE paid=? AND at IS NOT NULL')
    .get(ref).minor;
  rupiahBook(db, () => now).back(ref, BigInt(JSON.parse(order.terms).minor) - BigInt(gone), 'returned');
}

export function rehearsal(db, clock) {
  db.exec('CREATE TABLE IF NOT EXISTS rehearsals(what TEXT NOT NULL,op TEXT NOT NULL,times INTEGER NOT NULL,PRIMARY KEY(what,op))');
  const once = db.prepare('UPDATE rehearsals SET times=times-1 WHERE what=? AND op=? AND times>0');
  const until = db.prepare("SELECT 1 FROM rehearsals WHERE what='silent' AND times>?");
  const set = (what, op, times) =>
    db.prepare('INSERT INTO rehearsals VALUES(?,?,?) ON CONFLICT(what,op) DO UPDATE SET times=excluded.times').run(what, op, times);
  return {
    isSilent: () => Boolean(until.get(Date.now())),
    isDaily: () => Boolean(db.prepare("SELECT 1 FROM rehearsals WHERE what='daily'").get()),
    isQuiet: () => Boolean(db.prepare("SELECT 1 FROM rehearsals WHERE what='quiet'").get()),
    isNow: (what, op) => once.run(what, String(op)).changes > 0,
    /** How long a payment to a shop takes, and after how long it is in doubt. Milliseconds. */
    slow() {
      const of = (op) => db.prepare("SELECT times FROM rehearsals WHERE what='slow' AND op=?").get(op)?.times;
      return { takes: of('takes') ?? 0, doubt: of('doubt') ?? DOUBT_MS };
    },
    /** What its statement says, with the figures that are wrong on purpose. */
    statement(said) {
      const wrong = new Map(
        db
          .prepare("SELECT op,times FROM rehearsals WHERE what='wrong'")
          .all()
          .map((one) => [one.op, one.times]),
      );
      const lines = said.lines.map((line) =>
        wrong.has(line.ref) ? { ...line, minor: (line.minor.startsWith('-') ? '-' : '') + wrong.get(line.ref) } : line,
      );
      return { ...said, lines };
    },
    call([what, ...rest]) {
      const n = (text) => {
        if (!/^\d{1,12}$/.test(text ?? '')) throw new Error('A whole number is missing.');
        return Number(text);
      };
      if (what === 'leave') return rupiahBook(db, clock).leave(String(n(rest[0])));
      if ((what === 'lose' || what === 'deaf') && /^[a-z_]{1,20}$/.test(rest[0] ?? '')) return void set(what, rest[0], n(rest[1]));
      if (what === 'wrong' && /^[a-z0-9_-]{1,96}$/.test(rest[0] ?? '')) return void set(what, rest[0], n(rest[1]));
      if (what === 'silent') return void set(what, '', Date.now() + n(rest[0]) * 1000);
      if (what === 'hides' && n(rest[0]) < 5_000) return void db.prepare('UPDATE rate SET hides=? WHERE id=1').run(n(rest[0]));
      if (what === 'slow') return void [set(what, 'takes', n(rest[0]) * 1000), set(what, 'doubt', n(rest[1]) * 1000)];
      if (what === 'back' && /^[a-z0-9_-]{1,96}$/.test(rest[0] ?? '')) return takeBack(db, rest[0], clock());
      if (what === 'daily' || what === 'quiet') return void set(what, '', 1);
      if (what === 'clock') return void db.prepare('UPDATE clock SET offset=offset+? WHERE id=1').run(n(rest[0]));
      if (what === 'forget') return void db.exec('DELETE FROM codes; DELETE FROM journal; DELETE FROM orders');
      if (what === 'over') return void db.exec('DELETE FROM rehearsals; UPDATE rate SET hides=0');
      throw new Error('leave, lose, deaf, silent, clock, wrong, forget, daily, quiet, hides, slow, back or over');
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...order] = process.argv.slice(2);
  const db = new DatabaseSync(file, { timeout: 5000 });
  const { offset } = db.prepare('SELECT offset FROM clock WHERE id=1').get();
  rehearsal(db, () => Date.now() + offset).call(order);
}
