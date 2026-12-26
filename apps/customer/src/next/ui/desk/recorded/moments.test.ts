import { expect, test } from 'vitest';
import type { Live } from '../../../plug.ts';
import type { ReplayFrame, ReplayFutureOutcome, ReplayPosition, ReplayRunResult, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { createReplayPlug } from '../../replay/replay-plug.ts';
import { cameOf, fillsOf, momentOf, plays, shows } from './moments.ts';
import { playing } from './playing.ts';

/** The part of it that is read here, each field checked. */
const partial = <T>(some: Partial<T>): T => some as T;
/** The first of the hidden minutes in four quarters, with the figures of the real run: 24 December 2026, 18:15 UTC, a long of 2.5 BTC from 49380. */
const START = Date.UTC(2026, 11, 24, 18, 15),
  QUARTER = 15_000,
  MARKS = ['49199', '49100', '48990', '49050', '49060'];
const long = (mark: string, profit: string): ReplayPosition =>
  ({
    symbol: 'BTC-PERP',
    side: 'long',
    size: '2.5',
    entryPrice: '49380',
    markPrice: mark,
    leverage: 40,
    marginMode: 'isolated',
    margin: '3086.25',
    unrealisedPnl: profit,
    liquidationPrice: '48810.2',
  }) as ReplayPosition;
const S = partial<ReplayScenarioPublic>({
  id: 'btc-dec24-1815',
  title: '',
  subtitle: '',
  source: 'recorded',
  address: null,
  startMs: START,
  endMs: START + 600_000,
  primaryMarket: 'BTC-PERP',
  markets: [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      tickSize: '1',
      lotSize: '0.00001',
      markPrice: '49199',
      bid: '49198',
      ask: '49200',
    },
  ],
  leadCandles: [
    {
      symbol: 'BTC-PERP',
      candles: [
        { openMs: START - 60_000, openPrice: '49210', highPrice: '49220', lowPrice: '49190', closePrice: '49199', baseVolume: '15' },
      ],
    },
  ],
  startEquity: '4297.5',
  startCash: '1663.75',
  free: '1663.75',
  marginUsed: '3086.25',
  openProfit: '-452.5',
  positions: [long('49199', '-452.5')],
  orders: [],
  makerFeeBps: '1.5',
  takerFeeBps: '4.5',
  gaps: [],
});
const PROFIT = ['-452.5', '-700', '-975', '-825', '-800'];
const frame = (i: number, more: Partial<ReplayFrame> = {}): ReplayFrame =>
  ({
    atMs: START + i * QUARTER,
    equity: String(4750 + Number(PROFIT[i])),
    cash: '1663.75',
    openProfit: PROFIT[i],
    positions: [long(MARKS[i]!, PROFIT[i]!)],
    events: [],
    ...more,
  }) as ReplayFrame;
const SOLD = {
  what: 'stop',
  symbol: 'BTC-PERP',
  side: 'sell',
  size: '2.5',
  price: '48995',
  fee: '55.12',
  realisedPnl: '-1017.62',
  atMs: START + 2 * QUARTER,
};
const future = (frames: readonly ReplayFrame[]): ReplayFutureOutcome =>
  ({ refused: null, startEquity: '4297.5', endEquity: frames.at(-1)!.equity, frames }) as ReplayFutureOutcome;
const NOTHING = future(MARKS.map((_, i) => frame(i))),
  STOPPED = future(
    MARKS.map((_, i) =>
      i < 2
        ? frame(i)
        : frame(i, { equity: '3732.38', cash: '3732.38', openProfit: '0', positions: [], events: i === 2 ? [SOLD as never] : [] }),
    ),
  );
const RUN = partial<ReplayRunResult>({
  scenarioId: S.id,
  startMs: START,
  endMs: S.endMs,
  startEquity: '4297.5',
  baseline: NOTHING,
  changed: STOPPED,
  stepMarks: MARKS.map((markPrice, i) => ({ atMs: START + i * QUARTER, marks: [{ symbol: 'BTC-PERP', markPrice }] })),
  revealedCandles: [
    {
      symbol: 'BTC-PERP',
      candles: [
        { openMs: START, openPrice: '49199', highPrice: '49201', lowPrice: '48988', closePrice: '49055', baseVolume: '90' },
        { openMs: START + 60_000, openPrice: '49055', highPrice: '49300', lowPrice: '49050', closePrice: '49290', baseVolume: '40' },
      ],
    },
  ],
  difference: '0',
});
const STOP = {
  kind: 'protect',
  symbol: 'BTC-PERP',
  stopAction: 'set',
  stopPrice: '49000',
  targetAction: 'keep',
  targetPrice: null,
} as const;
const value = <T>(now: Live<T>): T => {
  const it = now.read();
  if (!('value' in it)) throw new Error('not known');
  return it.value;
};

// Catches: the end of a minute told while it still runs. Its low and its volume are known only once it is over.
test('a minute that is running says no more than the price has said', () => {
  const [now, ...rest] = cameOf(RUN, 'BTC-PERP', 1);
  expect(rest).toEqual([]);
  expect(now).toMatchObject({ openPrice: '49199', highPrice: '49199', lowPrice: '49100', closePrice: '49100', baseVolume: '0' });
  // Its last quarter: now the minute is whole.
  expect(cameOf(RUN, 'BTC-PERP', 3)).toMatchObject([{ lowPrice: '48988', highPrice: '49201', baseVolume: '90' }]);
});

// Catches: a desk that says one account in one box and another in the next, and a stop that still stands after it sold.
test('each moment says the account, the price and the orders of that moment, exactly as the run has them', () => {
  const before = momentOf(S, RUN, STOPPED, STOP, 1);
  expect(before).toMatchObject({ startEquity: '4050', openProfit: '-700', marginUsed: '3086.25' });
  expect(before.markets[0]).toMatchObject({ markPrice: '49100', bid: '49099', ask: '49101' });
  expect(before.orders).toMatchObject([{ kind: 'stop', side: 'sell', triggerPrice: '49000', size: '2.5', reduceOnly: true }]);
  expect(fillsOf(STOPPED, 1)).toEqual([]);
  const after = momentOf(S, RUN, STOPPED, STOP, 2);
  expect(after).toMatchObject({ startEquity: '3732.38', openProfit: '0', positions: [], orders: [] });
  expect(fillsOf(STOPPED, 4)).toMatchObject([{ side: 'sell', size: '2.5', price: '48995', fee: '55.12', profit: '-1017.62' }]);
});

test('what the desk has no place for goes to the page of the outcome', () => {
  expect(shows(S, null)).toBe(true);
  expect(shows(S, STOP)).toBe(true);
  expect(shows(S, { kind: 'close', symbol: 'BTC-PERP', share: '1', orderType: 'limit', price: '49300' } as never)).toBe(false);
  expect(plays(S, RUN)).toBe(true);
  // A price that is missing at one moment would stand still on the desk as if it were true.
  expect(plays(S, { ...RUN, stepMarks: RUN.stepMarks.map((x, i) => (i === 2 ? { ...x, marks: [] } : x)) })).toBe(false);
});

// Catches: a decision taken in the middle of the run, and a desk that keeps the end of one run when the same minute is asked again.
test('the same plug goes through the minutes and back to the first one, and nothing is decided meanwhile', async () => {
  const desk = playing(createReplayPlug, { scenario: S, onDecision: async () => ({ ok: true }) } as never),
    { plug } = desk,
    heard: string[] = [],
    stop = plug.account.watch(() => void heard.push(value(plug.account).equity)),
    chart = plug.candles('BTC-PERP', '1m'),
    hour = plug.candles('BTC-PERP', '1h');
  expect(value(chart)).toHaveLength(1);
  desk.show({ session: momentOf(S, RUN, STOPPED, STOP, 1), fills: [] });
  expect(Number(heard.at(-1))).toBe(4050);
  expect(value(plug.positions)[0]).toMatchObject({ mark: '49100' });
  expect(value(plug.orders)).toHaveLength(1);
  expect(value(chart)).toHaveLength(2);
  // The hour knows what the minute knows. Else the desk calls 49,190 the low of a price that stands at 49,100.
  expect(value(hour)).toMatchObject([{ l: 49100, c: 49100 }]);
  expect(await plug.review({ do: 'flip', market: 'BTC-PERP' } as never)).toMatchObject({ refused: 'replay.runs' });
  desk.show(null);
  expect(Number(heard.at(-1))).toBe(4297.5);
  expect(value(chart)).toHaveLength(1);
  expect(value(plug.orders)).toHaveLength(0);
  stop();
});
