import { expect, test } from 'vitest';
import type { TradeNote } from '../plug/notes.ts';
import { tradeKey } from './trade-key.ts';
import { notedOf, planKey, withSetups } from './trade-notes.ts';
import { closedIn, groupsOf } from './trade-results.ts';

let n = 0;
const note = (trade: string, words: string, setup: string | null = null): TradeNote => ({
  trade,
  market: trade.replace(/^next:/, '').split(':')[0]!,
  setup,
  words,
  at: new Date(Date.UTC(2026, 11, 1, 0, 0, n++)).toISOString(),
});
const [BTC, ETH] = ['BTC-PERP', 'ETH-PERP'];
const at = (market: string, openedAt: number) => ({ market, openedAt });

// Catches: the reason for one trade standing beside another, which nobody would notice until they learn the wrong thing from it.
test('a planned note goes with the next trade of its market and with no other', () => {
  const plan = note(planKey(BTC, 100), 'third test of the high', 'Breakout');
  const trades = [at(BTC, 50), at(ETH, 110), at(BTC, 120), at(BTC, 200)];
  const now = notedOf([plan], trades);
  expect([...now.of]).toEqual([[tradeKey(at(BTC, 120)), plan]]);
  expect(now.planned.size).toBe(0);
  // Nothing opened there yet.
  expect(notedOf([plan], trades.slice(0, 2)).planned.get(BTC)).toBe(plan);
  // Older trades aren't read: nobody says yet where it went, and it isn't offered as still to come.
  expect([notedOf([plan], null).of.size, notedOf([plan], null).planned.size]).toEqual([0, 0]);
  // A trade in between ended that nobody can tell: it may be that one's.
  const lost = notedOf([plan], trades, [{ market: BTC, at: 110 }]);
  expect([lost.of.size, lost.planned.size]).toEqual([0, 0]);
});

test('what was written on the trade itself stands before the plan, and a setup counts once however it is spelled', () => {
  const own = note(tradeKey(at(BTC, 120)), 'late, I chased it', 'breakout ');
  const plan = note(planKey(BTC, 100), 'third test', 'Breakout');
  const now = notedOf([own, plan, note(tradeKey(at(ETH, 1)), 'x', 'Fade')], [at(BTC, 120)]);
  expect(now.of.get(tradeKey(at(BTC, 120)))).toBe(own);
  expect(now.setups).toEqual(['Fade', 'Breakout']);
});

// Catches: "which of my setups earns money" answered with a trade in two setups, in none, or in the wrong one.
test('the results of each setup add up to the whole, the best first and what has none last', () => {
  const closed = (market: string, openedAt: number, result: string) => ({
    ...at(market, openedAt),
    id: `${market}${openedAt}`,
    side: 'long' as const,
    result,
    closedAt: openedAt + 10,
  });
  const trades = [closed(BTC, 1, '5'), closed(BTC, 20, '-2'), closed(ETH, 1, '-7.5'), closed(ETH, 20, '1')];
  const noted = notedOf(
    [note(tradeKey(at(BTC, 1)), '', 'breakout'), note(planKey(BTC, 15), '', 'Breakout'), note(tradeKey(at(ETH, 1)), '', 'Fade')],
    trades,
  );
  const all = withSetups(trades, noted);
  expect(groupsOf(all, 'Setup').map(({ name, results: { count, total } }) => [name, count, total])).toEqual([
    ['Breakout', 2, '3'],
    ['Fade', 1, '-7.5'],
    ['No setup', 1, '1'],
  ]);
  expect(closedIn(all, { setup: 'Breakout' }).map((one) => one.result)).toEqual(['5', '-2']);
  expect(closedIn(all, { setup: 'No setup' }).map((one) => one.result)).toEqual(['1']);
});
