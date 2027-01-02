// The shortest list is found, whatever else was pressed. `node --test tooling/bombadil/shorten.test.mjs`
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { asked, beganAt, core, likely, pressed, shorten } from './shorten.mjs';
import { RULES, shortStory } from './tested.mjs';

const state = (index, action, soon = false) => ({ index, metadata: { action }, soon });
const click = (name) => ({ Click: { fingerprint: { accessible_name: name, tag: 'button' }, point: { x: 1, y: 2 } } });

test('only what the fault takes is left, in its order', async () => {
  const list = Array.from({ length: 140 }, (_, i) => i);
  for (const needs of [[131, 137, 139], [3, 139], [139], [], [20, 21, 22, 90]]) {
    let tries = 0;
    const play = async (some) => (tries++, needs.every((n) => some.includes(n)) ? some : null);
    assert.deepEqual(await shorten([list], play, () => true), needs);
    assert.ok(tries < 70, `${needs}: ${tries}`);
  }
});
test('a guess that loses the fault is forgotten, and one that keeps it counts', async () => {
  const list = [{ TypeText: { text: '5' } }, 'Reload', click('Zoom in'), click('Review · long'), click('Confirm buy BTC')];
  assert.deepEqual(likely(list), list.slice(3));
  for (const needs of [
    [3, 4],
    [0, 4],
  ]) {
    const play = async (some) => (needs.every((n) => some.includes(list[n])) ? some : null);
    assert.deepEqual(
      await shorten([list], play, () => true, likely),
      needs.map((n) => list[n]),
    );
  }
});
test('a game that goes another way each time does not stand in the way of one that comes again', async () => {
  const play = async (some) => (some.includes('h') && some.includes('g') ? some : null);
  assert.deepEqual(await shorten([[...'abcdef'], [...'xyzugwh']], play, () => true), ['g', 'h']);
});
test('a market or a person chosen long before is kept beside the order that hangs on it', async () => {
  const own = (name) => ({ Custom: { name, arguments: [] } });
  const noise = (n) => Array.from({ length: 40 }, (_, i) => click(`Zoom ${n} ${i}`));
  const order = [own('write an order'), click('Review · short Enter'), click('Confirm sell NEAR futures Enter')];
  const near = click('NEAR-PERP · 24h');
  const list = [click('SOL-PERP · 24h'), near, ...noise(1), own('write an order'), ...noise(2), ...order];
  assert.deepEqual(core(list), [near, ...order]);
  let tries = 0;
  const play = async (some) => (tries++, [near, ...order].every((one) => some.includes(one)) ? some : null);
  assert.deepEqual(await shorten([list], play, () => true, likely, core), [near, ...order]);
  assert.ok(tries < 12, `${tries}`);
  const people = [own('sign-in ends'), ...noise(1), own('signs in'), ...noise(2)];
  assert.deepEqual(core(people), [own('sign-in ends'), own('signs in')]);
  assert.deepEqual(core([click('CardanoADA0.70000+5.65%'), click('You pay')]), [click('CardanoADA0.70000+5.65%')]);
});
test('what never comes again is said, and when time is up the best so far counts', async () => {
  assert.equal(
    await shorten(
      [[1, 2, 3]],
      async () => null,
      () => true,
    ),
    null,
  );
  let tries = 0;
  const got = await shorten(
    [[...'abcdefgh']],
    async (some) => (some.includes('h') ? some : null),
    () => tries++ < 2,
  );
  assert.deepEqual(got, [...'fgh']);
});
test('a fault that counts after ten seconds began with the press before them', () => {
  const states = [
    state(0, null),
    state(1, click('Confirm')),
    state(2, 'Wait', true),
    state(3, click('Zoom'), true),
    state(4, click('1h'), true),
  ];
  assert.equal(
    beganAt(states, 4, (s) => s.soon),
    2,
  );
  assert.deepEqual(pressed(states, 2), [click('Confirm')]);
  assert.equal(
    beganAt(states, 4, () => false),
    4,
  );
});
test('an action of a trace is asked for again as it was', () => {
  assert.deepEqual(asked({ Custom: { name: 'price', arguments: ['BTC', 1.1] } }), { Custom: { name: 'price', args: ['BTC', 1.1] } });
  assert.deepEqual(asked(click('Close')), { Click: { fingerprint: { accessibleName: 'Close', tag: 'button' }, point: { x: 1, y: 2 } } });
  assert.deepEqual(asked({ TypeText: { text: '1.5$' } }), { TypeText: { text: { Regexp: '1\\.5\\$' } } });
  assert.equal(asked('Reload'), 'Reload');
});
test('the list says for how long to look, and each rule with a clock is known by its name', () => {
  assert.deepEqual(shortStory([], 0), ['1. Open the page']);
  assert.deepEqual(shortStory([click('Confirm')], 10.2), ['1. Press "Confirm"', '2. wait 10 seconds']);
  const clocks = [
    ...readFileSync(new URL('./rules.ts', import.meta.url), 'utf8').matchAll(/export const (\w+) = within\([\d.]+, '(\w+)'\)/g),
  ];
  assert.ok(clocks.length > 5);
  for (const [, rule, as] of clocks) assert.equal(RULES[rule].as, as, rule);
});
