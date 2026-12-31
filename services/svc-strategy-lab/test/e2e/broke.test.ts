import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { COSTS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, labDatabase } from '../support/stack.js';

/** What breaks on our side is ours: it is tried again at the next press, and it is no try of theirs. */

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const HOURS = 60 * 24;
const PERIOD = { name: 'first', coin: 'BTC', interval: '1h', from: '2026-01-01', to: '2026-03-02' };
let market: Market;
let lab: Lab;
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    randomCandles(8, HOURS + 5, HOUR, START).map(rowOf),
    hourly(START, START + HOURS * HOUR, () => '0.00001'),
    START + HOURS * HOUR + 1_000_000,
  ).start();
  lab = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});

/** The candles of an idea are unreadable while `work` runs. */
async function withBrokenCandles<T>(which: 'test_set' | 'held_set', work: () => Promise<T>): Promise<T> {
  const kept = await lab.sql(
    (sql) =>
      sql`SELECT c.id, c.candles FROM candle_sets c JOIN ideas i ON ${which === 'test_set' ? sql`i.test_set` : sql`i.held_set`} = c.id`,
  );
  const put = (id: string, candles: unknown) =>
    lab.sql((sql) => sql`UPDATE candle_sets SET candles = ${JSON.stringify(candles)}::text::jsonb WHERE id = ${id}`);
  for (const { id } of kept) await put(id, null);
  try {
    return await work();
  } finally {
    for (const { id, candles } of kept) await put(id, candles);
  }
}

it('a test and a final check that broke on our side run at the next press, and count once', async () => {
  const { ideaId } = (await lab.post('/v1/ideas', PERIOD)).body;
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  const press = (door: 'tests' | 'final', money = '1000') => lab.post(`/v1/ideas/${ideaId}/${door}`, { strategyId, money, costs: COSTS });
  const idea = async () => (await lab.get('/v1/ideas')).body.ideas[0];

  const broke = await withBrokenCandles('test_set', () => press('tests'));
  expect(broke.body).toMatchObject({ money: null, startMoney: '1000' });
  expect([broke.body.state, broke.body.failure]).toEqual(['failed', { code: 'lab.failed', detail: expect.stringContaining('our side') }]);
  expect((await idea()).tries).toEqual({ thisIdea: 0, thisMarket: 0, elsewhere: 0 });
  // Another one meanwhile is the first try, and the one that broke comes after it.
  expect((await press('tests', '2000')).body.tryNumber).toBe(1);
  const again = await press('tests');
  expect(again.body).toMatchObject({ state: 'done', failure: null, tryNumber: 2, repeated: false, testId: broke.body.testId });
  expect((await press('tests')).body).toMatchObject({ repeated: true, tryNumber: 2 });

  const opened = await withBrokenCandles('held_set', () => press('final'));
  expect([opened.body.state, opened.body.failure.code]).toEqual(['failed', 'lab.failed']);
  expect(opened.body.trust).toBeNull();
  // Nobody has seen these days, so they are still closed.
  expect((await idea()).heldBack).toMatchObject({ state: 'closed', openedAt: null });
  const final = await press('final');
  expect(final.body).toMatchObject({ kind: 'final', state: 'done', repeated: false });
  expect((await idea()).heldBack.state).toBe('opened');
  expect((await press('final', '2000')).body.error).toBe('lab.held_back_used');
  expect((await idea()).tries.thisMarket).toBe(2);
});

it('deleting an idea keeps no try that broke on our side', async () => {
  const { ideaId } = (await lab.post('/v1/ideas', { ...PERIOD, name: 'bens', withoutHeldBack: true }, 'ben')).body;
  const draft = (await lab.post('/v1/drafts', { from: 'words', text: WORDS }, 'ben')).body;
  const { strategyId } = (await lab.post(`/v1/drafts/${draft.draftId}/confirm`, { hash: draft.hash }, 'ben')).body;
  const broke = await withBrokenCandles('test_set', () =>
    lab.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS }, 'ben'),
  );
  expect(broke.body.state).toBe('failed');
  expect((await lab.post(`/v1/ideas/${ideaId}/delete`, {}, 'ben')).body).toMatchObject({ triesKept: 0, finalUsed: false });
});
