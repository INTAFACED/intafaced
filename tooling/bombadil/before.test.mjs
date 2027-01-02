// `node --test tooling/bombadil/before.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../features/feature.mjs';
import { brought, counts, picks } from './before.mjs';

const world = await load(process.cwd());
const at = (...files) => picks(files, world);

// Catches: a change to how orders leave that goes in without a game, because its file moved or its record lost a word.
test('what sends an order or keeps a stop is played on the desk and on the phone', async () => {
  for (const file of ['apps/customer/src/next/live/orders/engine.ts', 'services/svc-trade/src/venue/user-venue-door.ts'])
    assert.deepEqual((await at(file)).slice(0, 2), ['Desk', 'Phone'], file);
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

const met = (rule, more) => ({ rule, games: 1, again: false, ...more });
// Catches: a change stopped for what main does as well, or for one single sight.
test('only what this change brought stops it', () => {
  const twice = met('sentOnlyAfterYes', { games: 2 });
  assert.deepEqual(brought([twice], []), [twice]);
  assert.deepEqual(brought([met('sentOnlyAfterYes', { again: true })], [met('worthIsReal')]).length, 1);
  assert.deepEqual(brought([twice], [met('sentOnlyAfterYes')]), []);
  assert.deepEqual(brought([met('worthIsReal')], []), []);
  assert.equal(counts(met('worthIsReal')), false);
});
