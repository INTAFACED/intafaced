import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, Live, Market } from '../../plug';
import { exchange } from '../orders/exchange.testkit';
import { createSay } from '.';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});
const now = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => {} });
const btc: Market = {
  id: BTC,
  kind: 'perp',
  base: 'BTC',
  quote: 'USDC',
  name: 'Bitcoin',
  maxLeverage: 40,
  priceStep: () => '1',
  sizeStep: '0.001',
  minValue: '10',
  group: 'crypto',
  open: true,
  closed: null,
};

/** The line as it is typed, read against the same engine that reviews it. */
const READING = { field: 'target', words: 'Reading the market. Your take profit comes with it.', weight: 'stops', reading: true };
async function typing(looked = true, shut = false) {
  const tab = exchange().tab(shut ? { acting: () => ({ owner: null }) as never } : {});
  // The engine knows a market once somebody looked at it.
  const look = () =>
    tab.review({
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'market',
      stop: '48000',
      target: 'none',
    });
  if (looked) await look();
  const type = createSay({
    markets: now([btc]),
    quotes: now({ [BTC]: { mark: '50000', bid: '49999', ask: '50001' } }),
    account: now({ equity: '100000', free: '80000' }),
    positions: now([]),
    orders: now([]),
    holdings: now([]),
    watchlist: now([]),
    setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
    lastRisk: () => null,
    preview: tab.preview,
    reads: tab.reads,
  });
  return {
    tab,
    look,
    said: (line: string) => type(line, null),
    draft: (line: string) => type(line, null).draft as Extract<Draft, { do: 'open' }>,
  };
}

// Catches: 200 at risk with "target 2r" that makes 317, because only the way to the stop was doubled and the fees weren't.
it.each([
  ['long btc risk 200 stop 48000 target 2r', 2, 1],
  ['short btc risk 200 stop 52000 target 2r', 2, -1],
  ['long btc risk 200 stop 49500 target 1.5r', 1.5, 1],
  ['long btc risk 200 stop 48000 target 3r at 49000', 3, 1],
])('makes that many times what is lost, fees paid: %s', async (line, r, way) => {
  const { tab, draft } = await typing();
  const d = draft(line);
  const made = await tab.review(d);
  if ('refused' in made) throw new Error(made.words);
  const [lost, won] = [-Number(made.preview.ifStop), Number(made.preview.ifTarget)];
  expect(lost).toBeGreaterThan(195);
  expect(won).toBeGreaterThanOrEqual(lost * r);
  // And no further than it has to be: one step nearer makes less than that.
  const nearer = tab.preview({ ...d, target: String(Number(d.target) - way) });
  expect(Number(nearer.ifTarget)).toBeLessThan(lost * r);
});

// Catches: in the first second "target 2r" stood at twice the way to the stop, which makes less than 2r, and could be pressed.
it('says no target and lets nothing be sent while the market is being read', async () => {
  const { look, said } = await typing(false);
  const line = 'long btc risk 200 stop 48000 target 2r';
  const early = said(line);
  expect(early.draft).toMatchObject({ do: 'open', stop: '48000', target: 'none' });
  expect(early.problems).toContainEqual(READING);
  await look();
  const now = said(line);
  expect(now.problems).toEqual([]);
  expect(Number((now.draft as { target: string }).target)).toBeGreaterThan(54_000);
});

// Catches: "Reading the market" for ever, and no way on, where no wallet is open and nothing is being read.
it('stays a line that can be opened where nothing is on its way', async () => {
  const { said } = await typing(false, true);
  const now = said('long btc risk 200 stop 48000 target 2r');
  expect(now.problems).toEqual([]);
  expect(now.draft).toMatchObject({ do: 'open', target: '54003' });
});
