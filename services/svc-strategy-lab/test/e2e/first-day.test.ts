import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { COSTS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, labDatabase } from '../support/stack.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The first day anybody could trade BTC there. The exchange also gives out older prices, of a time before that, with a volume of 0. */
const FIRST = Date.UTC(2023, 4, 12);
const TODAY = FIRST + 1_000 * DAY;
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const days = (seed: number, from: number) => randomCandles(seed, (TODAY - from) / DAY + 1, DAY, from).map(rowOf);
const SAYS = (coin: string, chart: string) =>
  `Buy ${coin} on the ${chart} chart when the 8 EMA crosses above the 21 EMA. Sell when it crosses below. 5% stop, 100% of my money.`;

let market: Market;
let lab: Lab;
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1d',
    [
      ...days(3, FIRST - 90 * DAY)
        .slice(0, 90)
        .map(([t, o, h, l, c]) => [t, o, h, l, c, '0.0'] as const),
      ...days(4, FIRST),
    ],
    hourly(FIRST, TODAY, () => '0.0000125'),
    TODAY + HOUR,
  ).start();
  // Listed at seven in the morning, 65 and 11 days ago.
  for (const [coin, ago] of [
    ['XTEN', 65],
    ['FRESH', 11],
  ] as const) {
    const listed = TODAY - ago * DAY;
    market.others.set(coin, days(5, listed));
    market.ownRates.set(
      coin,
      hourly(listed + 7 * HOUR, TODAY, () => '0.0000125'),
    );
  }
  lab = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});
const draftOf = async (coin: string, chart: string, person?: string) =>
  lab.post('/v1/drafts', { from: 'words', text: SAYS(coin, chart) }, person);

it('days: a test begins on the first day anybody could trade the coin, and that is said before the yes', async () => {
  const { body } = await lab.get('/v1/markets/BTC');
  expect(body.earliest.find((e: { interval: string }) => e.interval === '1d').day).toBe(day(FIRST));
  const draft = await draftOf('BTC', '1 day');
  expect(draft.status, JSON.stringify(draft.body)).toBe(200);
  expect(draft.body.earliest).toBe('2023-05-12');
  expect(draft.body.notes.map((n: { why: string }) => n.why).join(' ')).toContain('BTC has been traded here since 12 May 2023');
  // Whoever asks from long before gets all there is.
  const idea = await lab.post('/v1/ideas', { name: 'days', coin: 'BTC', interval: '1d', from: '2013-04-24', to: day(TODAY) });
  expect(idea.status, JSON.stringify(idea.body)).toBe(200);
  expect(idea.body.test).toMatchObject({ from: `${day(FIRST)}T00:00:00.000Z`, data: { candles: 700 } });
  const strategyId = await lab.strategy({ from: 'words', text: SAYS('BTC', '1 day') });
  const test = await lab.post(`/v1/ideas/${idea.body.ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
  expect([test.body.state, test.body.failure]).toEqual(['done', null]);

  // On a market that is too young for these days, other days would be another test.
  const there = await lab.post(`/v1/tests/${test.body.testId}/markets`, { coin: 'XTEN', costs: COSTS });
  expect([there.body.error, there.body.detail]).toEqual(['lab.period_too_early', expect.stringContaining(day(TODAY - 64 * DAY))]);
});

it('too few candles are said at once, with the length that would do, and nothing is fetched for it', async () => {
  const short = await draftOf('XTEN', '1 day');
  expect([short.status, short.body.error]).toEqual([400, 'lab.period_too_short']);
  expect(short.body.detail).toContain('64 candles of 1 day');
  expect(short.body.detail).toContain('"on the 4 hour chart"');
  expect(short.body.problems).toEqual([{ line: null, text: '', why: short.body.detail }]);
  const asked = await lab.post('/v1/ideas', { name: 'young', coin: 'XTEN', interval: '1d', from: '2023-01-01', to: day(TODAY) });
  expect([asked.body.error, asked.body.detail]).toEqual(['lab.period_too_short', short.body.detail]);
  // Ten whole days are too few hours, and enough quarters of an hour.
  const fresh = await draftOf('FRESH', '1 hour');
  expect([fresh.body.error, fresh.body.detail]).toEqual(['lab.period_too_short', expect.stringContaining('"on the 15 minute chart"')]);
  const enough = await draftOf('FRESH', '15 minute');
  expect([enough.status, enough.body.earliest]).toEqual([200, day(TODAY - 10 * DAY)]);
  expect(market.asked.filter((q) => /^candles (XTEN|FRESH)/.test(q))).toEqual([]);
  // When a coin began is asked once, for everybody.
  await draftOf('XTEN', '1 hour', 'ben');
  expect(market.asked.filter((q) => q === 'funding XTEN')).toHaveLength(1);
});

it.each(['all', 'rates'] as const)(
  'an idea on a coin nobody has asked for is read back at once while the exchange answers nothing (%s)',
  async (silent) => {
    const slow = await new Market(
      'BTC',
      '1h',
      randomCandles(7, 200, HOUR, FIRST).map(rowOf),
      hourly(FIRST, FIRST + DAY, () => '0'),
      FIRST + 200 * HOUR,
    ).start();
    for (const coin of ['XRP', 'HYPE', 'DOGE', 'XMR', 'XTEN', 'NEAR']) slow.others.set(coin, slow.candles);
    slow.silent = silent;
    // Reading ahead has begun by then, and stands in the same line.
    const own = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: slow.url, LAB_READY_COINS: 'BTC' });
    await own.start();
    const timed = async <T>(work: () => Promise<T>): Promise<[T, number]> => {
      const from = performance.now();
      return [await work(), performance.now() - from];
    };
    try {
      // Five people at once, and the last one waits no longer than the first.
      const all = await Promise.all(
        ['XRP', 'HYPE', 'DOGE', 'XMR', 'BTC'].map((coin, i) =>
          timed(() => own.post('/v1/drafts', { from: 'words', text: SAYS(coin, '1 hour') }, `person-${i}`)),
        ),
      );
      for (const [draft, ms] of all) {
        expect(draft.status, JSON.stringify(draft.body)).toBe(200);
        expect(draft.body).not.toHaveProperty('earliest');
        expect(ms).toBeLessThan(1_500);
      }
      // A coin whose name is an ordinary word is asked about, also before the list of coins was ever read.
      const near = await own.post('/v1/drafts', { from: 'words', text: 'Buy near when it falls 5% in a day. 3% stop' });
      expect([near.status, near.body.detail]).toEqual([400, expect.stringContaining('$NEAR')]);
      if (silent === 'all') return;
      const [rates, ms] = await timed(() => own.get('/v1/markets/XTEN'));
      expect([rates.status, rates.body.earliest.length]).toEqual([200, 6]);
      expect(ms).toBeLessThan(1_500);
    } finally {
      await own.stop();
      slow.stop();
    }
  },
);

it('a hole in the middle stays a no', async () => {
  const own = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await own.start();
  market.missing.add(FIRST + 400 * DAY);
  try {
    const idea = await own.post('/v1/ideas', { name: 'hole', coin: 'BTC', interval: '1d', from: day(FIRST), to: day(TODAY) });
    expect([idea.body.error, idea.body.detail]).toEqual(['lab.candles_missing', expect.stringContaining(day(FIRST + 400 * DAY))]);
  } finally {
    market.missing.clear();
    await own.stop();
  }
});

it('what the exchange has forgotten stays a no, when the coin is older than that', async () => {
  const start = Date.UTC(2026, 0, 1);
  const now = start + 5_100 * HOUR;
  const old = await new Market(
    'BTC',
    '1h',
    randomCandles(9, 5_101, HOUR, start).map(rowOf),
    hourly(start, now, () => '0'),
    now + 1,
  ).start();
  const own = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: old.url });
  await own.start();
  try {
    const idea = await own.post('/v1/ideas', { name: 'old', coin: 'BTC', interval: '1h', from: day(start), to: day(now) });
    expect([idea.body.error, idea.body.detail]).toEqual(['lab.period_too_early', expect.stringContaining('begins on 2026-01-06')]);
    // The whole past of a coin comes in pieces, the newest first, and each piece stays.
    expect((await own.get('/v1/markets/BTC')).body.earliest.find((e: { interval: string }) => e.interval === '1h').day).toBe('2026-01-06');
  } finally {
    await own.stop();
    old.stop();
  }
});
