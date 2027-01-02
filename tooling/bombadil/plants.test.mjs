// Every rule has a planted fault, and the one that needs a memory keeps exactly what it should. `node --test tooling/bombadil/plants.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLANTS } from './plants.mjs';
import { RULES } from './tested.mjs';

// Catches: a rule that nobody ever saw turn red. It may be blind, and then its green means nothing.
test('every rule has a planted fault, and every planted fault a rule', () => {
  const planted = new Set(Object.values(PLANTS).map((one) => one.rule));
  assert.deepEqual(
    Object.keys(RULES).filter((rule) => !planted.has(rule)),
    [],
  );
  assert.deepEqual(
    [...planted].filter((rule) => !(rule in RULES)),
    [],
  );
});

test('a trade that ended while the line was cut stays in the lists it stood in, and nothing else changes', () => {
  const { answer } = PLANTS['a trade that stays after it ended while the line was cut'];
  const trade = (symbol) => ({ symbol, entryPrice: '1', unrealisedPnl: '0' });
  const [btc, sol] = [trade('BTC-PERP'), trade('SOL-PERP')];
  assert.deepEqual(answer({ a: [btc, sol], b: [] }, []), { a: [btc, sol], b: [] });
  assert.deepEqual(answer({ a: [sol], b: [] }, []), { a: [sol], b: [] });
  assert.deepEqual(answer({ a: [], b: [] }, ['BTC-PERP']), { a: [btc], b: [] });
});
