import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { COSTS, PINE, PINE_SETTINGS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, labDatabase } from '../support/stack.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const HOURS = 60 * 24;
const PERIOD = { name: 'my secret name', coin: 'BTC', interval: '1h', from: '2026-01-01', to: '2026-03-02' };
const candles = (seed: number) => randomCandles(seed, HOURS + 5, HOUR, START).map(rowOf);
/** A word that is nowhere but in what this person typed. */
const SECRET = '// zebra';
const pine = (stop: string) => ({ from: 'pine', text: `${PINE}\n${SECRET}`, settings: { ...PINE_SETTINGS, stopPercent: stop } });

let market: Market;
beforeAll(async () => {
  const rates = hourly(START, START + HOURS * HOUR, () => '0.00001');
  market = await new Market('BTC', '1h', candles(8), rates, START + HOURS * HOUR + 1_000_000).start();
  market.others.set('ETH', candles(9));
});
afterAll(() => market?.stop());
const start = async (env: Record<string, string> = {}): Promise<Lab> => {
  const made = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url, ...env });
  await made.start();
  return made;
};
const ask = (lab: Lab, ideaId: string, strategyId: string, kind: 'tests' | 'final' = 'tests') =>
  lab.post(`/v1/ideas/${ideaId}/${kind}`, { strategyId, money: '1000', costs: COSTS });

/** Every row of every table that somebody's idea is in, as text. */
const everything = (lab: Lab): Promise<string> =>
  lab.sql(async (sql) => {
    const tables = await sql<
      { name: string }[]
    >`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'strategy_lab' AND table_name NOT IN ('candles', 'funding_rates')`;
    const rows = await Promise.all(tables.map(async ({ name }) => ({ name, rows: await sql`SELECT * FROM ${sql(name)}` })));
    return JSON.stringify(rows, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
  });

it('a deleted idea is gone with its words, rules, tests and results, and every try goes on counting', async () => {
  const lab = await start();
  const { ideaId } = (await lab.post('/v1/ideas', { ...PERIOD, triesElsewhere: 7 })).body;
  // Typed on the way and never confirmed, or confirmed and never tested: nobody could ever delete these by themselves.
  await lab.post('/v1/drafts', pine('9'));
  await lab.strategy(pine('8'));
  const [one, two] = [await lab.strategy({ from: 'words', text: WORDS }), await lab.strategy(pine('4'))];
  await ask(lab, ideaId, one);
  const { testId } = (await ask(lab, ideaId, two)).body;
  expect((await ask(lab, ideaId, two, 'final')).body.state).toBe('done');
  expect((await lab.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS })).body.state).toBe('done');
  const luck = async () => {
    const other = (await lab.post('/v1/ideas', { ...PERIOD, name: 'next', withoutHeldBack: true })).body;
    const strategyId = await lab.strategy({ from: 'words', text: WORDS.replace('8 EMA', '5 EMA') });
    const { trust, tryNumber } = (await ask(lab, other.ideaId, strategyId)).body;
    return { other, trust, tryNumber };
  };
  const before = await luck();
  expect(before.tryNumber).toBe(3);
  expect(await everything(lab)).toContain('zebra');

  const gone = await lab.post(`/v1/ideas/${ideaId}/delete`);
  expect(gone.status, JSON.stringify(gone.body)).toBe(200);
  expect(gone.body).toMatchObject({ ideaId, coin: 'BTC', triesKept: 3, finalUsed: true });
  expect(gone.body.says).toContain('you have tried 3 times on BTC');
  expect(gone.body.says).toContain('final check of these days is used up');

  // Not one word of it is left anywhere, and neither is what the lab made of it on another market.
  const left = await everything(lab);
  for (const word of ['zebra', PERIOD.name, 'Other markets', ideaId]) expect(left).not.toContain(word);
  expect((await lab.get('/v1/ideas')).body.ideas.map((i: { name: string }) => i.name)).toEqual(['next']);
  expect((await lab.get('/v1/strategies')).body.strategies).toHaveLength(1);
  for (const path of [`/v1/tests/${testId}`, `/v1/ideas/${ideaId}/tests`]) expect((await lab.get(path)).body.error).toBe('lab.not_found');
  expect((await lab.post(`/v1/ideas/${ideaId}/delete`)).body.error).toBe('lab.not_found');

  // The other idea is judged exactly as before, digit for digit, and the next try is the fourth.
  const now = (await lab.get('/v1/ideas')).body.ideas[0];
  expect(now.tries).toEqual({ thisIdea: 1, thisMarket: 3, elsewhere: 7 });
  const [test] = (await lab.get(`/v1/ideas/${now.ideaId}/tests`)).body.tests;
  expect((await lab.get(`/v1/tests/${test.testId}`)).body.trust).toEqual(before.trust);
  // The days it held back were seen in the final check, so nobody holds them back a second time.
  expect((await lab.post('/v1/ideas', { ...PERIOD, name: 'again' })).body.error).toBe('lab.held_back_seen');
  expect((await ask(lab, now.ideaId, await lab.strategy({ from: 'words', text: WORDS }))).body.tryNumber).toBe(4);
  await lab.stop();
});

it('what another idea still needs stays, and nobody deletes for somebody else', async () => {
  const lab = await start();
  const [a, b] = [
    (await lab.post('/v1/ideas', { ...PERIOD, withoutHeldBack: true })).body.ideaId,
    (await lab.post('/v1/ideas', { ...PERIOD, name: 'second', withoutHeldBack: true })).body.ideaId,
  ];
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  const first = (await ask(lab, a, strategyId)).body;
  const kept = (await ask(lab, b, strategyId)).body;
  await lab.post(`/v1/tests/${first.testId}/markets`, { coin: 'ETH', costs: COSTS });
  expect((await lab.post(`/v1/ideas/${a}/delete`, {}, 'ben')).body.error).toBe('lab.not_found');
  expect((await lab.post(`/v1/ideas/${a}/delete`)).status).toBe(200);
  expect((await lab.get(`/v1/tests/${kept.testId}`)).body.money).toEqual(kept.money);
  expect((await lab.get(`/v1/tests/${kept.testId}/markets`)).body.markets.map((m: { coin: string }) => m.coin).sort()).toEqual([
    'BTC',
    'ETH',
  ]);
  // With the last idea that has these rules, they go everywhere.
  expect((await lab.post(`/v1/ideas/${b}/delete`)).body.triesKept).toBe(2);
  expect((await lab.get('/v1/ideas')).body.ideas).toEqual([]);
  expect((await lab.get('/v1/strategies')).body.strategies).toEqual([]);
  await lab.stop();
});

it('deleting while the test is being worked out leaves nothing of it, and gives nothing of the hour back', async () => {
  const lab = await start({ LAB_TESTS_PER_HOUR: '1', LAB_IDEAS_PER_HOUR: '1' });
  const { ideaId } = (await lab.post('/v1/ideas', PERIOD)).body;
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  await lab.proc?.kill();
  // Frozen with the result in its hands, before it is stored.
  await lab.start({ stopAt: 'test-worked-out' });
  const lost = ask(lab, ideaId, strategyId).catch(() => null);
  await lab.frozenAt('test-worked-out');
  await lab.proc?.kill();
  await lost;
  await lab.start();
  const [answer, gone] = await Promise.all([
    lab.sql((sql) => sql`UPDATE tests SET worked_on_at = worked_on_at - interval '1 minute'`).then(() => ask(lab, ideaId, strategyId)),
    lab.post(`/v1/ideas/${ideaId}/delete`),
  ]);
  expect(gone.body.triesKept).toBe(1);
  expect(['done', undefined]).toContain(answer.body.state);
  const left = await lab.sql(
    (sql) =>
      sql`SELECT (SELECT count(*)::int FROM tests) AS tests, (SELECT count(*)::int FROM test_trades) AS trades, (SELECT count(*)::int FROM candle_sets) AS sets`,
  );
  expect(left[0]).toEqual({ tests: 0, trades: 0, sets: 0 });
  expect((await lab.post('/v1/ideas', { ...PERIOD, name: 'more' })).body.error).toBe('lab.busy');
  expect(lab.proc?.output).not.toContain('a test broke');
  await lab.stop();
});

it('what somebody never named is said with the draft and with the strategy, until they name it', async () => {
  const lab = await start();
  const say = async (text: string) => {
    const draft = (await lab.post('/v1/drafts', { from: 'words', text })).body;
    const strategy = (await lab.post(`/v1/drafts/${draft.draftId}/confirm`, { hash: draft.hash })).body;
    return [draft.notNamed, strategy.notNamed, strategy.strategyId];
  };
  const bare = 'Buy BTC when the 8 EMA crosses above the 21 EMA. Sell when it crosses below. Use a 5% stop.';
  const [draft, strategy, id] = await say(bare);
  expect([draft, strategy]).toEqual([
    ['interval', 'size'],
    ['interval', 'size'],
  ]);
  // On another market it is still not named.
  const { ideaId } = (await lab.post('/v1/ideas', { ...PERIOD, withoutHeldBack: true })).body;
  const { testId } = (await ask(lab, ideaId, id)).body;
  const there = (await lab.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS })).body;
  const all = (await lab.get('/v1/strategies')).body.strategies;
  expect(all.find((s: { strategyId: string }) => s.strategyId === there.strategyId).notNamed).toEqual(['interval', 'size']);
  // The same rules with the words said: the same strategy, and now they are named.
  const named = `${bare} Trade the 1 hour chart with 100% of my money.`;
  expect(await say(named)).toEqual([[], [], id]);
  expect((await lab.get('/v1/strategies')).body.strategies.find((s: { strategyId: string }) => s.strategyId === id).text).toBe(named);
  await lab.stop();
});
