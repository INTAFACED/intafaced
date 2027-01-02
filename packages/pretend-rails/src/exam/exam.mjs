/**
 * The exam for payment partners. Any partner sits it before it is connected:
 *
 *   node src/exam/exam.mjs src/exam/pretend.mjs            the pretend partner, which passes
 *   node src/exam/exam.mjs src/exam/pretend.mjs day        the same, where a number is good for a day only. It passes as well
 *   node src/exam/exam.mjs src/exam/broken.mjs             one that is broken on purpose, which fails
 *   node src/exam/exam.mjs src/exam/broken.mjs refund      broken in another way (`WAYS` there)
 *
 * It ends with 0 only if every question was asked and answered right, with 1 if one was wrong, and with 2 if one couldn't be asked.
 *
 * To let another partner sit it, write one file like `pretend.mjs`. Its `name` is shown, and its `open(folder)` gives:
 * - `ask(question)`: the questions of svc-bank's own connection (`crates/svc-bank/src/automations/bank/`). It fails with `NoAnswer` when none came.
 * - `hands`: what can be brought about in the partner's test place. `lose(op)`: the next one is done and its answer never comes. `silent(on)`: no answer to
 *   anything. `clock(ms)`: its time goes on. `leave(rupiah)`: so much is left. `market()`: hundredths of a rupiah for a dollar, from another source.
 *   `forge(ref)`: a stranger says that this one is paid. `back(ref)`: what it paid comes back. One that is missing leaves its questions unasked.
 * - `offers`: `{ tills: false }` for one that only pays. Questions about shops of its own aren't its job then.
 * - `agreed`: the sentences of `../terms.mjs` that the partner has read and said yes to, in writing and before the first shop.
 * - `answers`: what it wrote, in its own words, to each part of `ASKED` in `../terms.mjs`. The exam shows them, and a person reads them.
 * - `close()`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sitAll } from './questions.mjs';

const [file, ...how] = process.argv.slice(2);
if (!file) throw new Error('Which partner? node src/exam/exam.mjs src/exam/pretend.mjs');
const partner = await import(pathToFileURL(resolve(file)).href);
const folder = mkdtempSync(join(tmpdir(), 'partner-exam-'));
let said;
let about = '';
try {
  const open = await partner.open(folder, ...how);
  about = open.about ?? '';
  try {
    said = await sitAll(open);
  } finally {
    await open.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
const WORDS = new Map([
  [true, 'right  '],
  [false, 'WRONG  '],
  [null, 'unasked'],
]);
const its = said.filter((one) => one.isJob !== false);
const count = (is) => its.filter((one) => one.isRight === is).length;
const lines = said.flatMap(({ asks, isRight, isJob, why }, n) => [
  `${String(n + 1).padStart(2)}  ${isJob === false ? 'not its' : WORDS.get(isRight)}  ${asks}`,
  `             ${why}`,
]);
const end = count(false) > 0 ? 'Failed' : count(null) > 0 ? 'Not finished' : 'Passed';
const sum = `${end}: ${count(true)} of ${its.length} right, ${count(false)} wrong, ${count(null)} unasked.${its.length < said.length ? ` ${said.length - its.length} not its job.` : ''}`;
process.stdout.write([`The exam of ${partner.name}. ${about}`.trim(), '', ...lines, '', sum, ''].join('\n'));
process.exitCode = count(false) > 0 ? 1 : count(null) > 0 ? 2 : 0;
