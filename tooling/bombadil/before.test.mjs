// `node --test tooling/bombadil/before.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../features/feature.mjs';
import { counts, judged, picks, table } from './before.mjs';
import { plain, replays } from './compare.mjs';

const world = await load(process.cwd());
const at = (...files) => picks(files, world);

// Catches: a change to how orders leave that goes in without a game, because its file moved or its record lost a word.
test('what sends an order or keeps a stop is played on the desk and on the phone', async () => {
  for (const file of ['apps/customer/src/next/live/orders/engine.ts', 'services/svc-trade/src/venue/user-venue-door.ts'])
    assert.deepEqual((await at(file)).slice(0, 2), ['Desk', 'Phone'], file);
});
// Catches: new words in the review of a cancel, played only where hardly anybody cancels an order, because only the record of margin named the file.
test('what the review of a cancel says is played where orders are cancelled', async () => {
  assert.deepEqual((await at('apps/customer/src/next/live/orders/plan.ts')).slice(0, 2), ['Desk', 'Phone']);
});
test('what moves dollars, or adds up what somebody has, is played in the money rooms', async () => {
  for (const file of ['apps/customer/src/next/live/moves/sending/book.ts', 'apps/customer/src/next/live/money/have.ts'])
    assert.ok((await at(file)).includes('Money rooms'), file);
});
// Catches: a change to which dollars are on their way that went in without a game, because no record names that file (#23608).
test('a small file that no record names counts as its folder does', async () => {
  assert.ok((await at('apps/customer/src/next/live/money/once.ts')).includes('Money rooms'));
  assert.deepEqual((await at('apps/customer/src/next/live/orders/leaves.ts')).slice(0, 2), ['Desk', 'Phone']);
  assert.deepEqual(await at('apps/customer/src/next/live/money/tax-file.ts'), []);
});
// Catches: a robot that stops before its first game and goes in, because nothing played it (#23549).
test('a change to the robot is played by the robot', async () => {
  for (const file of ['tooling/bombadil/world.mjs', 'tooling/bombadil/rules.ts', 'tooling/bombadil/ears.js'])
    assert.deepEqual(await at(file), ['Phone', 'Money rooms'], file);
  assert.deepEqual(await at('tooling/bombadil/world.mjs', 'services/svc-trade/src/venue/user-venue-door.ts'), [
    'Desk',
    'Phone',
    'Money rooms',
  ]);
});
// Catches: everybody waiting six minutes for a word, a test or a page the robot never opens.
test('most changes wait for nothing', async () => {
  const none = [
    'apps/customer/src/next/live/orders/orders.test.ts',
    'apps/customer/src/next/manual/pages/desk.ts',
    'services/svc-identity/src/preferences/preferences.ts',
    'tooling/bombadil/README.md',
    'tooling/bombadil/judge.test.mjs',
    'docs/agents/day.md',
  ];
  assert.deepEqual(await at(...none), []);
});

const click = (name) => ({ Click: { fingerprint: { accessible_name: name, tag: 'button' }, point: { x: 1, y: 2 } } });
const list = [click('Close BTC'), click('Confirm close 0.02 BTC')];
const example = { rule: 'sentOnlyAfterYes', list, names: ['sell # BTC left without a press'], start: 'day' };
const met = (more) => ({ rule: example.rule, name: 'An order left', games: 1, again: true, private: true, example, steps: [], ...more });
/** What becomes of a fault when main answers so, game by game. */
async function against(runs, fault = met(), onMain = []) {
  const left = [...runs];
  const compared = await replays(
    [example],
    async () => left.shift()(),
    () => left.length > 0,
  );
  return judged([fault], compared, onMain)[0];
}
const broke =
  (names, made = list) =>
  () => ({ names, made, ended: false });
const held =
  (made = list) =>
  () => ({ names: [], made, ended: true });
const fails = () => {
  throw new Error('the world failed: sell 0.02 BTC');
};

// Catches: a change stopped for what main does as well, because main's random games missed it.
test('a fault that main has at the same presses stops nobody, even if it takes a second game', async () => {
  const one = await against([held(), broke(example.names, [list[0], click('Confirm close 0.03 BTC')])]);
  assert.deepEqual([one.how, one.stops], ['same', false]);
});
// Catches: the same fault taken for two, because each game gives its orders and its people new names (walk 53293880488).
test('the name of an order and a wallet of that day do not tell two faults apart', () => {
  const left = (coin, name) => plain(`buy 0.0211 ${coin} left without a press of its own (${name}-again)`);
  assert.equal(left('BTC-PERP', 'myeddjg3'), left('BTC-PERP', 'myedezts'));
  assert.notEqual(left('BTC-PERP', 'myeddjg3'), left('SOL-PERP', 'myeddjg3'));
  const went = (to) => plain(`12.5 from trading to ${to} left once more than this person sent it`);
  assert.equal(went('0x1f4aC09be1'), went('0xe09d11fa27'));
});
// Catches: a fault let in because main's own games broke the same rule at something else.
test('a fault that the same presses do not bring on main stops the change, whatever else main met', async () => {
  const one = await against([held(), held(), held()], met(), [met({ example: null })]);
  assert.deepEqual([one.how, one.stops], ['held', true]);
  assert.match(one.why, /played there 3 times.*may be something else/);
});
test('the same rule broken in another way is another fault', async () => {
  const other = ['buy # ETH left without a press'];
  assert.deepEqual([(await against([broke(other)])).how, (await against([broke(other)])).stops], ['other', true]);
  // Two of the change's games met the other one, and the example shows only the first.
  const fault = met({ games: 3, names: [example.names, other, other] });
  assert.equal((await against([broke(example.names)], fault)).how, 'more');
  assert.equal((await against([broke(example.names)], met({ names: [example.names, other] }))).how, 'same');
});
// Catches: "main is fine", or "main does it too", said of a game that never got there.
test('what could not be compared says so and stays red', async () => {
  const cut = () => ({ names: [], made: list, ended: false });
  for (const [runs, how] of [
    [[fails], 'failed'],
    [[held([list[0]])], 'astray'],
    [[broke(example.names, [list[0]])], 'astray'],
    [[cut], 'astray'],
    [[], 'no time'],
  ]) {
    const one = await against(runs);
    assert.deepEqual([one.how, one.stops], [how, true]);
    assert.match(one.why, /NOT COMPARED/);
  }
  const never = met({ again: false, games: 2, example: null });
  assert.deepEqual([judged([never], [], [never])[0].how, judged([never], [], [never])[0].stops], ['none', true]);
  assert.equal(judged([met()], [], [])[0].stops, true);
});
test('one single sight stops nobody', () => {
  const once = met({ again: false, example: null });
  assert.equal(counts(once), false);
  assert.equal(judged([once], [], [])[0].stops, false);
});
// Catches: a rule, an amount or a press near money on a public page.
test('the table says of what is near money only that it is there', async () => {
  const said = table([await against([fails]), await against([broke(example.names)])]);
  assert.match(said, /Something near money .* NOT COMPARED.* yes \|\n\| Something near money .* no \|/);
  assert.doesNotMatch(said, /An order left|sell|BTC|sentOnlyAfterYes/);
});
