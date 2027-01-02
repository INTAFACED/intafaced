import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { judged, MAY_WAIT, NEEDED } from './interrupted.mjs';

const CARD = { what: MAY_WAIT, state: 'soon', why: 'no new card can be made here yet' };
/** A day on which everything was seen, and the card isn't open. `change` may turn a part into another one, or into nothing. */
const walkedDay = (change = (one) => one) =>
  Object.entries(NEEDED).map(([row, parts]) => ({
    row,
    pictures: [],
    seconds: 1,
    parts: [...parts.map((what) => ({ what, state: 'works' })), ...(row === 'The answer gets lost' ? [CARD] : [])]
      .map(change)
      .filter(Boolean),
  }));
const all = Object.values(NEEDED).flat();

test('a day on which everything was seen is fine, and the card that isn’t open is told apart', () => {
  const { rows, tally } = judged(walkedDay());
  assert.deepEqual(tally, { needed: all.length, work: all.length, broken: [], notOpen: [MAY_WAIT] });
  assert.deepEqual(rows, walkedDay());
});

// Catches: a green day on which the second payment or the stop was never looked at.
test('no part can break, go missing or stay shut without the day ending red', () => {
  for (const what of all)
    for (const to of [null, { what, state: 'broken', why: 'it broke' }, { what, state: 'soon', why: 'not yet' }, { what }]) {
      const { rows, tally } = judged(walkedDay((one) => (one.what === what ? to : one)));
      assert.deepEqual(tally, { needed: all.length, work: all.length - 1, broken: [what], notOpen: [MAY_WAIT] });
      assert.equal(rows.flatMap((row) => row.parts).filter((one) => one.state === 'broken').length, 1);
    }
  const card = judged(walkedDay((one) => (one === CARD ? { ...one, state: 'broken' } : one))).tally;
  assert.deepEqual([card.broken, card.notOpen], [[MAY_WAIT], []], 'a card that is open and fails');
});

test('a row that never came, or a day nobody began, is red too', () => {
  const { tally } = judged(walkedDay().slice(0, -1));
  assert.deepEqual(tally.broken, NEEDED['Tomorrow, elsewhere']);
  assert.deepEqual(judged([]).tally, { needed: all.length, work: 0, broken: all, notOpen: [] });
  const stranger = { row: 'Sign up', parts: [{ what: 'Somebody new gets in', state: 'broken', why: 'nobody got in' }], pictures: [] };
  assert.ok(judged([...walkedDay(), stranger]).tally.broken.includes('Somebody new gets in'));
});

// Catches: a part that got another name, which would only show after the merge, on main.
test('each part that has to be seen is one the walk has', () => {
  const source = ['interrupted.mjs', 'day/after.mjs'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  for (const what of [...all, MAY_WAIT]) assert.ok(source.includes(`part('${what}'`), what);
});
