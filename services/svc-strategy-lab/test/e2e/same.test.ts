import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { COSTS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, labDatabase } from '../support/stack.js';

/** Whoever says an idea again has to get the same result again, or they stop believing the lab. */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 0, 1);
const TODAY = START + 230 * DAY;
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

let market: Market;
let lab: Lab;
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    randomCandles(12, 240 * 24, HOUR, START).map(rowOf),
    hourly(START, START + 240 * DAY, () => '0.0000125'),
    TODAY + 6.8 * HOUR,
  ).start();
  lab = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});

const spreadOf = async (person?: string): Promise<{ bps: string; from: string }> => {
  const { body } = await lab.get('/v1/markets/BTC', person);
  return { bps: body.spreadBps, from: body.spreadFrom };
};
const firstDay = async (): Promise<string> =>
  (await lab.get('/v1/markets/BTC')).body.earliest.find((e: { interval: string }) => e.interval === '1h').day;

it('the same words give the same days and the same cents, ten minutes later and the day after', async () => {
  const [first, spread] = [await firstDay(), await spreadOf()];
  // The exchange gives out 5,000 hours, and at seven in the morning the oldest whole day drops out of them.
  for (const hours of [7.2, 23.9]) {
    market.now = TODAY + hours * HOUR;
    expect([await firstDay(), await spreadOf()]).toEqual([first, spread]);
    expect((await spreadOf('ben')).bps).toBe(spread.bps);
  }
  const again = async () => {
    const strategyId = await lab.strategy({ from: 'words', text: WORDS });
    const [known] = (await lab.get('/v1/ideas')).body.ideas;
    const idea = known ?? (await lab.post('/v1/ideas', { name: 'same', coin: 'BTC', interval: '1h', from: first, to: day(TODAY) })).body;
    expect(idea.test?.from, JSON.stringify(idea)).toBe(`${first}T00:00:00.000Z`);
    const costs = { ...COSTS, spreadBps: (await spreadOf()).bps };
    return (await lab.post(`/v1/ideas/${idea.ideaId}/tests`, { strategyId, money: '1000', costs })).body;
  };
  const one = await again();
  expect([one.state, one.repeated]).toEqual(['done', false]);
  market.now = TODAY + 3 * DAY;
  const two = await again();
  expect([two.testId, two.repeated, two.money.net]).toEqual([one.testId, true, one.money.net]);
  // What was read once stays, so for somebody new the past has grown at its end and is not shorter at its beginning.
  expect(await firstDay()).toBe(first);
  expect((await spreadOf('ben')).bps).not.toBe(spread.bps);
  expect((await spreadOf()).from).toContain('the same as in your last test');
  // Not for ever: when the market has become another one, a result with the old spread would be too good.
  [market.gap, market.now] = [40, TODAY + 4 * DAY];
  expect(Number((await spreadOf()).bps)).toBeGreaterThan(20 * Number(spread.bps));
  market.gap = 0.5;
});

it('a spread that somebody typed is no look at the market, and is never handed back as one', async () => {
  market.now = TODAY + 5 * DAY;
  const { ideaId } = (await lab.get('/v1/ideas')).body.ideas[0];
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  const typed = await lab.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: { ...COSTS, spreadBps: '0' } });
  expect(typed.body.state).toBe('done');
  expect(Number((await spreadOf()).bps)).toBeGreaterThan(0);
});

it('in the first minutes of a day a test ends a day earlier, instead of a no', async () => {
  const late = TODAY + 6 * DAY;
  market.now = late + 5 * 60_000;
  const asked = { name: 'midnight', coin: 'BTC', interval: '1h', from: day(late - 40 * DAY), withoutHeldBack: true };
  const idea = await lab.post('/v1/ideas', { ...asked, to: day(late) }, 'ben');
  expect([idea.status, idea.body.test?.to], JSON.stringify(idea.body)).toEqual([200, `${day(late - DAY)}T00:00:00.000Z`]);
  const tomorrow = await lab.post('/v1/ideas', { ...asked, to: day(late + DAY) }, 'ben');
  expect(tomorrow.body.error).toBe('lab.period_invalid');
});

it('rules that come back as numbers never take the place of the words somebody typed', async () => {
  const draft = await lab.post('/v1/drafts', { from: 'words', text: WORDS });
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  expect(await lab.strategy({ from: 'format', text: JSON.stringify(draft.body.strategy) })).toBe(strategyId);
  const [kept] = (await lab.get('/v1/strategies')).body.strategies;
  expect([kept.text, kept.from]).toEqual([WORDS, 'words']);
  // Words that mean the same are still theirs, so those said last are shown.
  const other = WORDS.replace('Use a 3% stop', 'A 3% stop');
  expect(await lab.strategy({ from: 'words', text: other })).toBe(strategyId);
  expect((await lab.get('/v1/strategies')).body.strategies[0].text).toBe(other);
});
