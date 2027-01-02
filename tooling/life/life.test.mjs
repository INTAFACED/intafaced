// Does the verdict tell the truth? The real loop and the real step.mjs over a fixture of one payment, without a machine, a bank or a page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const here = import.meta.dirname;
const real = (file) => JSON.stringify(new URL(`./${file}?real`, import.meta.url).href);
// `until` asks three times without waiting, and the receipts are compared by the walk's own code.
const fakes = {
  './world.mjs': `export { cents, said } from ${real('adds.mjs')};
    export const day = { is: 'well', cuts: 0 }, wait = async () => {}, restartBank = wait, PORTS = {};
    export const answered = wait, exchange = wait, onChain = wait, rows = wait, terminal = wait, tool = wait;
    export const until = async (what, ask) => {
      for (let i = 0; i < 3; i++) { const x = await ask().catch(() => null); if (x) return x; }
      throw new Error(what + " didn't happen");
    };`,
  './sum.mjs': `export { line } from ${real('adds.mjs')};
    export const start = async () => ({}), sum = async (me) => me.sum;`,
  './parts.mjs': `export class Gap extends Error {}
    export const begin = async (t) => ({ me: t, events: [] });
    export const LIFE = globalThis.fakeLife = [];`,
  './eyes.mjs': `export { promisesKnow } from ${real('eyes.mjs')};
    export const listKnows = async (me) => me.list, appKnows = async () => ({ wrong: [] }), history = async (me) => me.history();`,
};
registerHooks({
  resolve: (name, from, next) =>
    fakes[name] && from.parentURL?.startsWith(new URL('.', import.meta.url).href)
      ? { url: `data:text/javascript,${encodeURIComponent(fakes[name])}`, shortCircuit: true }
      : next(name, from),
});
const { live, question } = await import('./life.mjs');
const { Gap } = await import('./parts.mjs');

const pays = { name: 'a friend gets dinner money', run: async () => {} };
const transfer = {
  name: 'a client pays by bank',
  async run() {
    throw new Gap('the bank takes no transfers');
  },
};
/** 25 left the wallet. `says` is what its receipt says each time it is asked, the last answer for good. */
const person = (...says) => ({
  sum: { off: 0n, parts: {}, came_in: {}, spendingToday: 0n, left: [{ tx: '0x1', log: 0, amount: 25_000_000n, home: false }] },
  list: { there: true, wrong: null },
  history: async () => ({ list: '', missing: [], twice: [] }),
  wallet: async (route) =>
    route === '/open'
      ? { ward: { used: '25' }, open: [] }
      : { receipts: [{ state: 'done', fact: { id: '1:0x1:0', amount: says.length > 1 ? says.shift() : says[0] } }], next: null },
});
async function lives(me, steps = [pays], more = {}) {
  const words = [];
  const { faults, missing } = await live({ t: me, kit: {}, print: (x) => words.push(x), steps, ...more });
  return { faults, missing, words: words.join('\n') };
}
/** What the walk runs: the printed step itself, over the same fixture. */
async function step(me, steps, ...args) {
  globalThis.fakeLife.splice(0, Infinity, ...steps);
  const code = execFileSync(process.execPath, [path.join(here, 'step.mjs'), ...args], { encoding: 'utf8' }).replace(
    '`${process.cwd()}/tooling/life/life.mjs`',
    JSON.stringify(new URL('./life.mjs', import.meta.url).href),
  );
  const AsyncFunction = (async () => {}).constructor;
  // A function made from text has no address of its own, so the import is handed in.
  await new AsyncFunction('t', 'kit', 'print', 'load', code.replace('await import(', 'await load('))(
    me,
    {},
    () => {},
    (file) => import(file),
  );
}
const WHOLE = /ONE WHOLE LIFE/;

test('a complete day whose receipts agree passes', async () => {
  const { faults, missing, words } = await lives(person('25'));
  assert.deepEqual([faults, missing], [[], []]);
  assert.match(words, /ONE WHOLE LIFE, AND EVERY STEP ADDS UP\. 1 steps/);
  await step(person('25'), [pays]);
});
test('one cent in a receipt fails the run, and is named', async () => {
  const { faults, words } = await lives(person('25.01'));
  assert.equal(faults.length, 1);
  assert.match(faults[0], /dinner money: the receipts say something else: 25\.00 left the wallet, and its receipt says 25\.01/);
  assert.match(words, /FAULTS\n/);
  assert.doesNotMatch(words, WHOLE);
  await assert.rejects(step(person('25.01'), [pays]), /1 things don't hold/);
});
test('a receipt that is only a moment late is no fault', async () => {
  const { faults, words } = await lives(person('25.01', '25'));
  assert.deepEqual(faults, []);
  assert.match(words, WHOLE);
});
test('a step that could not run leaves the day incomplete, whole or half', async () => {
  const { faults, missing, words } = await lives(person('25'), [pays, transfer]);
  assert.deepEqual([faults, missing], [[], ['a client pays by bank: the bank takes no transfers']]);
  assert.match(words, /INCOMPLETE/);
  assert.doesNotMatch(words, WHOLE);
  await assert.rejects(step(person('25'), [pays, transfer]), /^Error: incomplete: 1 not seen$/);
  await assert.rejects(step(person('25'), [pays, transfer], 'twice', 'second'), /incomplete: 1 not seen/);
  await assert.rejects(step(person('25.01'), [pays, transfer]), /1 things don't hold, incomplete: 1 not seen/);
});
test('what could not be compared is not seen', async () => {
  const noList = await lives({ ...person('25'), list: { there: false, wrong: null } });
  assert.match(noList.missing.join(), /Activity has no list/);
  const noHistory = await lives({ ...person('25'), history: () => Promise.reject(new Error('no Activity tab')) });
  assert.deepEqual(noHistory.missing, ['the history: no Activity tab']);
  assert.doesNotMatch(noList.words + noHistory.words, WHOLE);
});
test('half a day and a day without looking pass as what they are', async () => {
  const steps = [pays, { ...pays, name: 'the landlord', apart: true }, pays, pays];
  for (const [more, says] of [
    [{ goes: 'twice', bad: 'first' }, /HALF A LIFE.* 2 steps.*first half, 2 steps left out/],
    [{ goes: 'twice', bad: 'second' }, /HALF A LIFE.* 3 steps.*second half, 1 steps left out/],
    [{ looks: false }, /ONLY THE SUMS OF A LIFE/],
  ]) {
    const { faults, missing, words } = await lives(person('25'), steps, more);
    assert.deepEqual([faults, missing], [[], []]);
    assert.match(words, says);
    assert.doesNotMatch(words, WHOLE);
  }
});
test('a day on which Activity disagrees says so in its last line', async () => {
  const { words } = await lives({ ...person('25'), list: { there: true, wrong: '1.00 stands in no line' } });
  assert.match(words, /Activity or the app said something else after 1 steps/);
});

test('the same question about another payment is the same question, and its answer is lost only once', () => {
  const ask = (id, end) => question(`http://127.0.0.1/api/people-pay/v1/reviews/${id}/${end}?x=1`);
  const [one, two] = ['03269022-adee-4d00-801b-f69fd0663f16', '804d9122-0697-4784-88c8-08f20db0a877'];
  assert.equal(ask(one, 'pressed'), '/api/people-pay/v1/reviews/:id/pressed');
  assert.equal(ask(one, 'pressed'), ask(two, 'pressed'));
  assert.notEqual(ask(one, 'pressed'), ask(one, 'sign'));
});
