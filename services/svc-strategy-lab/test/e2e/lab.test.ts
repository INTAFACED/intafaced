import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { parseAmount } from '@intafaced/money-math';
import { REFUSALS, testReplySchema, type RefusalCode, type TestReply } from '@intafaced/strategy-lab-contract';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { CODE, CODE_SETTINGS, COSTS, PINE, PINE_SETTINGS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, http, labDatabase, until, type Reply } from '../support/stack.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const DAYS = 100;
const candles = randomCandles(42, DAYS * 24 + 5, HOUR, START).map(rowOf);
const PERIOD = { name: 'first', coin: 'BTC', interval: '1h', from: '2026-01-01', to: '2026-04-11' };

let market: Market;
let lab: Lab;
const start = async (env: Record<string, string> = {}): Promise<Lab> => {
  const made = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url, ...env });
  await made.start();
  return made;
};
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    candles,
    hourly(START, START + DAYS * 24 * HOUR, (h) => (h % (5 * HOUR) === 0 ? '-0.00002' : '0.0000125')),
    START + DAYS * 24 * HOUR + 1_000_000,
  ).start();
  lab = await start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});
const refused = (r: Reply, code: RefusalCode, says = ''): void => {
  expect([r.body.error, r.body.detail]).toEqual([code, expect.stringContaining(says)]);
  expect(r.status).toBeGreaterThanOrEqual(400);
  expect(Object.keys(REFUSALS)).toContain(r.body.error);
};
const addsUp = (t: TestReply): void => {
  const m = t.money as NonNullable<TestReply['money']>;
  const a = parseAmount;
  expect(a(m.gross) - a(m.venueFees) - a(m.appFees) - a(m.spread) - a(m.slippage) - a(m.delay) - a(m.funding)).toBe(a(m.net));
  expect(t.trades.reduce((s, x) => s + a(x.net), 0n)).toBe(a(m.net));
  expect(a(m.end) - a(m.start)).toBe(a(m.net));
};

describe('from an idea to a result', () => {
  it('all three ways in are read back, confirmed and tested, with every cost', async () => {
    const mine = await start();
    const idea = await mine.post('/v1/ideas', PERIOD);
    expect(idea.body).toMatchObject({
      heldBack: { state: 'closed', from: '2026-03-12T00:00:00.000Z' },
      test: { data: { candles: 70 * 24, network: 'pretend' } },
      tries: { thisMarket: 0 },
    });
    const ways = [
      { from: 'words', text: WORDS },
      { from: 'pine', text: PINE, settings: PINE_SETTINGS },
      { from: 'code', text: CODE, settings: CODE_SETTINGS },
    ];
    for (const [i, way] of ways.entries()) {
      const strategyId = await mine.strategy(way);
      const r = await mine.post(`/v1/ideas/${idea.body.ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const t = testReplySchema.parse(r.body);
      expect(t).toMatchObject({ state: 'done', tryNumber: i + 1, repeated: false, costs: { appFeeBps: '2', appFeeLabel: 'TEST' } });
      expect(t.trades.length).toBeGreaterThan(10);
      expect(t.trades.every((x) => x.closedAt <= t.to && x.decidedAt >= t.from)).toBe(true);
      expect(t.trust?.checks.find((c) => c.name === 'no_looking_ahead')?.state).toBe('good');
      expect(t.trust?.checks.find((c) => c.name === 'repeatable')?.state).toBe('good');
      expect(t.trust?.checks.find((c) => c.name === 'tries')?.says).toContain(i === 0 ? 'tried once' : `${i + 1} times`);
      expect(Number(t.money?.funding)).not.toBe(0);
      expect(t.loss?.seen.deepestFall.percent).toBe(t.money?.deepestFallPercent);
      expect(t.skippedCount).toBeGreaterThanOrEqual(t.skipped.length);
      expect(Number(t.loss?.wholeTest?.oneIn20.percent)).toBeGreaterThan(Number(t.loss?.wholeTest?.oneIn2.percent));
      expect(t.loss?.says.at(-1)).toMatch(/^Nobody can know the worst/);
      addsUp(t);
    }
    // The same again is not a new try.
    const strategies = (await mine.get('/v1/strategies')).body.strategies;
    // Every letter that was typed or pasted comes back, to change it later.
    expect(strategies.map((s: { text: string }) => s.text)).toEqual([CODE, PINE, WORDS]);
    const again = await mine.post(`/v1/ideas/${idea.body.ideaId}/tests`, {
      strategyId: strategies[0].strategyId,
      money: '1000.00',
      costs: COSTS,
    });
    expect(again.body).toMatchObject({ repeated: true, tryNumber: 3 });
    expect((await mine.get('/v1/ideas')).body.ideas[0].tries).toEqual({ thisIdea: 3, thisMarket: 3, elsewhere: 0 });
    await mine.stop();
  });

  it('nothing is tested that was not confirmed, word for word', async () => {
    const draft = await lab.post('/v1/drafts', { from: 'words', text: WORDS });
    refused(await lab.post(`/v1/drafts/${draft.body.draftId}/confirm`, { hash: 'ab'.repeat(32) }), 'lab.hash_wrong');
    expect(draft.body.readBack.length).toBeGreaterThan(4);
    const idea = await lab.post('/v1/ideas', { ...PERIOD, name: 'unconfirmed' });
    refused(
      await lab.post(`/v1/ideas/${idea.body.ideaId}/tests`, { strategyId: draft.body.draftId, money: '1000', costs: COSTS }),
      'lab.not_found',
    );
  });

  it('one account never sees what another has', async () => {
    const idea = (await lab.get('/v1/ideas')).body.ideas[0];
    expect((await lab.get(`/v1/ideas/${idea.ideaId}/tests`, 'ben')).body.error).toBe('lab.not_found');
    expect((await lab.get('/v1/ideas', 'ben')).body.ideas).toEqual([]);
    expect((await http(lab.url, 'GET', '/v1/ideas')).body.error).toBe('lab.sign_in');
  });
});

describe('costs and candles', () => {
  it('refuses a blank cost by name, and a blank app fee', async () => {
    const strategyId = await lab.strategy({ from: 'words', text: WORDS });
    const { ideaId } = (await lab.get('/v1/ideas')).body.ideas[0];
    refused(
      await lab.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: { ...COSTS, slippageBps: undefined } }),
      'lab.cost_unset',
      'slippage',
    );
    const bare = await start({ LAB_APP_FEE_BPS: '', LAB_APP_FEE_LABEL: '' });
    const idea = await bare.post('/v1/ideas', PERIOD);
    const own = await bare.strategy({ from: 'words', text: WORDS });
    refused(await bare.post(`/v1/ideas/${idea.body.ideaId}/tests`, { strategyId: own, money: '1000', costs: COSTS }), 'lab.app_fee_unset');
    expect((await bare.get('/v1/ideas')).body.ideas[0].tries.thisIdea).toBe(0);
    await bare.stop();
  });

  it('names a hole in the candles instead of filling it', async () => {
    const mine = await start();
    market.missing.add(START + 30 * 24 * HOUR);
    try {
      refused(await mine.post('/v1/ideas', PERIOD), 'lab.candles_missing', '2026-01-31T00:00:00.000Z to 2026-01-31T01:00:00.000Z');
    } finally {
      market.missing.clear();
      await mine.stop();
    }
  });

  it('refuses periods it cannot test', async () => {
    const mine = await start();
    refused(await mine.post('/v1/ideas', { ...PERIOD, to: '2026-04-20' }), 'lab.period_invalid', 'not over yet');
    refused(await mine.post('/v1/ideas', { ...PERIOD, from: '2026-04-05' }), 'lab.period_too_short', 'at least 200 candles');
    refused(await mine.post('/v1/ideas', { ...PERIOD, from: '2026-02-30' }), 'lab.period_invalid');
    refused(await mine.post('/v1/ideas', { ...PERIOD, coin: 'GONE' }), 'lab.market_unknown');
    await mine.stop();
  });

  it('says so when the venue does not answer', async () => {
    const mine = await start();
    market.down = true;
    try {
      refused(await mine.post('/v1/ideas', PERIOD), 'lab.source_down');
    } finally {
      market.down = false;
    }
    expect((await mine.post('/v1/ideas', PERIOD)).status).toBe(200);
    await mine.stop();
  });
});

describe('the held-back period opens once', () => {
  const ask = (l: Lab, ideaId: string, kind: 'tests' | 'final', strategyId: string, money = '1000') =>
    l.post(`/v1/ideas/${ideaId}/${kind}`, { strategyId, money, costs: COSTS });

  it('twice, at the same moment, with another strategy, and under another idea', async () => {
    const mine = await start();
    const a = (await mine.post('/v1/ideas', PERIOD)).body.ideaId as string;
    const twin = (await mine.post('/v1/ideas', { ...PERIOD, name: 'twin' })).body.ideaId as string;
    const one = await mine.strategy({ from: 'words', text: WORDS });
    const two = await mine.strategy({ from: 'pine', text: PINE, settings: PINE_SETTINGS });

    refused(await ask(mine, a, 'final', one), 'lab.try_first');
    expect((await ask(mine, a, 'tests', one, '3000')).status).toBe(200);
    refused(await ask(mine, a, 'final', one), 'lab.try_first', 'the same money and costs');
    for (const [idea, s] of [
      [a, one],
      [twin, two],
      [a, two],
    ] as const)
      expect((await ask(mine, idea, 'tests', s)).status).toBe(200);
    // No try has loaded a held-back candle, and none is shown.
    expect((await mine.get(`/v1/ideas/${a}/tests`)).body.tests.every((t: { kind: string }) => t.kind === 'try')).toBe(true);

    // Two strategies at the same moment, over two ideas holding back the same days: one gets in.
    const answers = await Promise.all([ask(mine, a, 'final', one), ask(mine, a, 'final', two), ask(mine, twin, 'final', two)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    for (const r of answers.filter((x) => x.status === 409)) refused(r, 'lab.held_back_used');
    const won = testReplySchema.parse(answers.find((r) => r.status === 200)?.body);
    expect(won).toMatchObject({ kind: 'final', from: '2026-03-12T00:00:00.000Z', to: '2026-04-11T00:00:00.000Z' });
    expect(won.trades.every((t) => t.decidedAt > won.from)).toBe(true);
    addsUp(won);

    const states = (await mine.get('/v1/ideas')).body.ideas.map((i: { heldBack: { state: string } }) => i.heldBack.state);
    expect(states.sort()).toEqual(['opened', 'spoiled']);
    // The same test again shows the same answer. Another amount of money is another test.
    const winner = answers.findIndex((r) => r.status === 200);
    const [idea, s] = (
      [
        [a, one],
        [a, two],
        [twin, two],
      ] as const
    )[winner] as readonly [string, string];
    expect((await ask(mine, idea, 'final', s)).body).toMatchObject({ repeated: true, testId: won.testId });
    refused(await ask(mine, idea, 'final', s, '2000'), 'lab.held_back_used');
    // Those days are now known, so no later idea can hold them back.
    refused(await mine.post('/v1/ideas', { ...PERIOD, name: 'later' }), 'lab.held_back_seen');
    expect((await mine.post('/v1/ideas', { ...PERIOD, name: 'later', withoutHeldBack: true })).body.heldBack.state).toBe('none');
    const rows = await mine.sql((sql) => sql`SELECT count(*)::int AS n FROM seen_days WHERE how = 'final'`);
    expect(rows[0]?.n).toBe(30);
    await mine.stop();
  });

  it('no other idea may show the days that are still held back', async () => {
    const mine = await start();
    await mine.post('/v1/ideas', PERIOD);
    refused(await mine.post('/v1/ideas', { ...PERIOD, name: 'peek', withoutHeldBack: true }), 'lab.held_back_protected', '2026-03-12');
    // Shorter periods end before them, but then hold back days already tested.
    refused(await mine.post('/v1/ideas', { ...PERIOD, name: 'short', to: '2026-03-12' }), 'lab.held_back_seen');
    await mine.stop();
  });

  // Catches: an idea that lost its final check without a word, or that still looks like one whose check is only not made yet.
  it('another idea may show them only once every idea that loses its check was named, and those say so for good', async () => {
    const mine = await start();
    const keeps = async (name: string): Promise<string> => (await mine.post('/v1/ideas', { ...PERIOD, name })).body.ideaId;
    const strategyId = await mine.strategy({ from: 'words', text: WORDS });
    const states = async (): Promise<Record<string, string>> =>
      Object.fromEntries(
        (await mine.get('/v1/ideas')).body.ideas.map((i: { name: string; heldBack: { state: string } }) => [i.name, i.heldBack.state]),
      );
    const [a, b] = [await keeps('first'), await keeps('twin')];
    const before = (await ask(mine, a, 'tests', strategyId)).body as TestReply;
    const peek = { ...PERIOD, name: 'peek', withoutHeldBack: true };
    const no = await mine.post('/v1/ideas', peek);
    refused(no, 'lab.held_back_protected', '1 more of your ideas would lose theirs too');
    expect(no.body.wouldLose).toEqual([
      { ideaId: a, name: 'first' },
      { ideaId: b, name: 'twin' },
    ]);
    // Beside it stand the days on which nobody loses anything, with or without days kept back for this one.
    expect(no.body.costsNothing).toEqual({ from: PERIOD.from, to: '2026-03-12' });
    const late = { ...PERIOD, name: 'late', from: '2026-02-01' };
    const { costsNothing } = (await mine.post('/v1/ideas', late)).body;
    expect(costsNothing).toEqual({ from: '2026-02-01', to: '2026-03-29' });
    const made = (await mine.post('/v1/ideas', { ...late, ...costsNothing })).body;
    expect(made.heldBack).toMatchObject({ state: 'closed', from: '2026-03-12T00:00:00.000Z' });
    expect(await states()).toEqual({ first: 'closed', twin: 'closed', late: 'closed' });
    await mine.post(`/v1/ideas/${made.ideaId}/delete`);

    // A yes to one of the two is no yes to both, and nobody can say yes for somebody else.
    refused(await mine.post('/v1/ideas', { ...peek, givesUp: [a] }), 'lab.held_back_protected');
    expect(await states()).toEqual({ first: 'closed', twin: 'closed' });
    await mine.post('/v1/ideas', { ...PERIOD, name: 'hers' }, 'ben');
    expect((await mine.post('/v1/ideas', { ...peek, givesUp: [a, b] })).status).toBe(200);
    expect(await states()).toEqual({ first: 'spoiled', twin: 'spoiled', peek: 'none' });
    expect((await mine.get('/v1/ideas', 'ben')).body.ideas[0].heldBack.state).toBe('closed');

    refused(await ask(mine, a, 'final', strategyId), 'lab.held_back_used');
    const after = (await mine.get(`/v1/tests/${before.testId}`)).body as TestReply;
    const unseen = (t: TestReply) => t.trust?.checks.find((c) => c.name === 'unseen_days');
    expect(unseen(before)).toBeUndefined();
    expect(unseen(after)).toMatchObject({ state: 'not_known', says: expect.stringMatching(/^You tested another idea on the days/) });
    // The result itself stays as it was.
    expect([after.money, after.trades]).toEqual([before.money, before.trades]);
    // Deleting the one that looked brings nothing back.
    const { ideaId: peeked } = (await mine.get('/v1/ideas')).body.ideas.find((i: { name: string }) => i.name === 'peek');
    await mine.post(`/v1/ideas/${peeked}/delete`);
    expect(await states()).toEqual({ first: 'spoiled', twin: 'spoiled' });
    await mine.stop();
  });

  it('a sentence that lacks nothing but its stop is told what was understood of it', async () => {
    const say = (text: string) => lab.post('/v1/drafts', { from: 'words', text });
    const no = await say('buy BTC when the 14 RSI is below 30, sell when it is above 55');
    refused(no, 'lab.incomplete', 'say the stop');
    expect(no.body.understood).toEqual([
      'Market: BTC, on 1 hour candles. It decides only when a candle closes.',
      'Buy (go long) when the RSI of the closing price over 14 candles is below 30.',
      'Leave the long position when the RSI of the closing price over 14 candles is above 55.',
    ]);
    // Something else is missing too, so nothing is claimed.
    expect((await say('buy the dip on BTC')).body.understood).toBeUndefined();
  });
});

describe('killed', () => {
  it.each(['test-stored', 'test-worked-out'] as const)('at %s: the try counts once and gets its result', async (point) => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
    const strategyId = await mine.strategy({ from: 'words', text: WORDS });
    await mine.proc?.kill();
    await mine.start({ stopAt: point });
    const lost = mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS }).catch(() => null);
    await mine.frozenAt(point);
    await mine.proc?.kill();
    expect(await lost).toBeNull();
    // The dead process's hold on the test runs out after half a minute; here it is shortened.
    await mine.sql((sql) => sql`UPDATE tests SET worked_on_at = worked_on_at - interval '1 minute'`);
    await mine.start();
    const r = await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
    expect(r.body).toMatchObject({ state: 'done', repeated: true, tryNumber: 1 });
    addsUp(testReplySchema.parse(r.body));
    expect((await mine.get('/v1/ideas')).body.ideas[0].tries.thisMarket).toBe(1);
    const [n] = await mine.sql(
      (sql) => sql`SELECT (SELECT count(*)::int FROM tests) AS tests, (SELECT count(*)::int FROM test_trades) AS trades`,
    );
    expect(n).toEqual({ tests: 1, trades: r.body.trades.length });
    await mine.stop();
  });

  it('while the held-back period opens: it is open, for that strategy only', async () => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
    const [one, two] = [
      await mine.strategy({ from: 'words', text: WORDS }),
      await mine.strategy({ from: 'pine', text: PINE, settings: PINE_SETTINGS }),
    ];
    for (const strategyId of [one, two]) await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
    await mine.proc?.kill();
    await mine.start({ stopAt: 'final-stored' });
    void mine.post(`/v1/ideas/${ideaId}/final`, { strategyId: one, money: '1000', costs: COSTS }).catch(() => null);
    await mine.frozenAt('final-stored');
    await mine.proc?.kill();
    await mine.start();
    refused(await mine.post(`/v1/ideas/${ideaId}/final`, { strategyId: two, money: '1000', costs: COSTS }), 'lab.held_back_used');
    expect((await mine.post(`/v1/ideas/${ideaId}/final`, { strategyId: one, money: '1000', costs: COSTS })).body).toMatchObject({
      state: 'done',
      repeated: true,
    });
    await mine.stop();
  });
});

describe('many tries', () => {
  it('30 tries of one idea: the count is shown, and the best of them is judged by it', async () => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', { ...PERIOD, triesElsewhere: 70 })).body;
    let best: TestReply | null = null;
    for (let fast = 3; fast < 13; fast += 1) {
      for (const slow of [20, 30, 45]) {
        const text = WORDS.replace('8 EMA', `${fast} EMA`).replace('21 EMA', `${slow} EMA`);
        const strategyId = await mine.strategy({ from: 'words', text });
        const { body } = await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
        if (best === null || Number(body.money.net) > Number(best.money?.net)) best = body;
      }
    }
    const seen = (await mine.get(`/v1/tests/${best?.testId}`)).body as TestReply;
    expect(seen.trust?.checks.find((c) => c.name === 'tries')?.says).toContain('100 times');
    expect(seen.trust?.verdict).not.toBe('nothing_against_it');
    // A new idea does not start the count again.
    const second = await mine.post('/v1/ideas', { ...PERIOD, name: 'second' });
    expect(second.body.tries).toEqual({ thisIdea: 0, thisMarket: 30, elsewhere: 70 });
    await mine.stop();
  });

  it('ten identical requests at once are one try', async () => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
    const strategyId = await mine.strategy({ from: 'words', text: WORDS });
    const all = await Promise.all(
      Array.from({ length: 10 }, () => mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS })),
    );
    expect(new Set(all.map((r) => r.body.testId)).size).toBe(1);
    expect(all.filter((r) => r.body.repeated === false)).toHaveLength(1);
    expect((await mine.get('/v1/ideas')).body.ideas[0].tries.thisMarket).toBe(1);
    await mine.stop();
  });
});

describe('many accounts', () => {
  it("one account's slow code never holds up another, and who has none in work goes first", async () => {
    const mine = await start();
    const slow = (k: number, turns: number): string => `function onBar() { let x = ${k}; for (let i = 0; i < ${turns}; i += 1) x += i; }`;
    /** Another person with an idea. */
    const somebody = async (person: string, texts: Record<string, unknown>[]) => {
      mine.person = person;
      const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
      const strategies = [];
      for (const text of texts) strategies.push(await mine.strategy(text));
      return { person, ideaId, strategies };
    };
    const code = (k: number, turns: number) => ({ from: 'code', text: slow(k, turns), settings: CODE_SETTINGS });
    // The first of b takes the longest, so b still has one in work when a place gets free.
    const [a, b, c] = [
      await somebody('a', [code(1, 15_000), code(2, 15_000)]),
      await somebody('b', [code(3, 40_000), code(4, 1)]),
      await somebody('c', [{ from: 'words', text: WORDS }]),
    ];
    const ask = (who: typeof a, i: number) => {
      mine.person = who.person;
      return mine.post(`/v1/ideas/${who.ideaId}/tests`, { strategyId: who.strategies[i], money: '1000', costs: COSTS });
    };
    const begun = async (): Promise<string[]> =>
      (await mine.sql((sql) => sql`SELECT strategy_id FROM tests WHERE worked_on_at IS NOT NULL`)).map((r) => r.strategy_id as string);
    const [a1, a2, b1, b2, c1] = [...a.strategies, ...b.strategies, ...c.strategies] as [string, string, string, string, string];

    const answers = [ask(a, 0), ask(a, 1)];
    await until('both slow ones are in work', async () => (await begun()).length === 2);
    // There is still a place for somebody else.
    answers.push(ask(b, 0));
    await until('the other account is in work', async () => (await begun()).includes(b1), 10_000);
    answers.push(ask(b, 1));
    await until('one is waiting', async () => (await mine.sql((sql) => sql`SELECT 1 FROM tests WHERE strategy_id = ${b2}`)).length === 1);
    expect(await begun()).not.toContain(b2);
    // The youngest of all, but of an account without any in work.
    answers.push(ask(c, 0));
    await until('it waits too', async () => (await mine.sql((sql) => sql`SELECT 1 FROM tests WHERE strategy_id = ${c1}`)).length === 1);
    expect(await begun(), 'no place got free before both waited').toHaveLength(3);
    const next = await until(
      'a place is free',
      async () => {
        const now = await begun();
        return (now.includes(b2) || now.includes(c1)) && now;
      },
      200_000,
    );
    expect(next).toContain(c1);
    await Promise.all(answers);
    await until('all are done', async () => (await mine.sql((sql) => sql`SELECT 1 FROM tests WHERE state = 'done'`)).length === 5, 200_000);
    expect(new Set(await begun())).toEqual(new Set([a1, a2, b1, b2, c1]));
    await mine.stop();
  });
});

describe('foreign code', () => {
  it('gets no network, files, clock or environment, and cannot stop the lab', async () => {
    const settings = CODE_SETTINGS;
    const draft = (text: string) => lab.post('/v1/drafts', { from: 'code', text, settings });
    refused(await draft('function onBar() { return fetch("http://127.0.0.1") }'), 'lab.code_failed', "'fetch' is not defined");
    refused(await draft('function onBar() { return process.env.DATABASE_URL }'), 'lab.code_failed', "'process' is not defined");
    refused(await draft('function onBar() { return require("fs") }'), 'lab.code_failed', "'require' is not defined");
    refused(await draft('function onBar() { return Date.now() }'), 'lab.code_failed', "'Date' is not defined");
    refused(await draft('function onBar() { return Math.random() > 0.5 ? "long" : "flat" }'), 'lab.code_failed', 'Math.random');
    refused(await draft('function onBar() { while (true) {} }'), 'lab.code_too_slow');
    refused(await draft('while (true) {}'), 'lab.code_too_slow');
    // Memory and time are both limited; which of the two ends this one first depends on the computer.
    expect((await draft('const a = []; function onBar() { for (;;) a.push(new Array(1e6).fill(1)) }')).body.error).toMatch(
      /^lab\.code_too_(big|slow)$/,
    );
    refused(await draft('const a = new Array(3e7).fill(1); function onBar() {}'), 'lab.code_too_big');
    refused(await draft('const x = 1'), 'lab.code_failed', 'no function onBar');
    // What it throws is text for the trader, never more than one line of it.
    refused(await draft("function onBar() { throw new Error('a\\nok long\\nb') }"), 'lab.code_failed', 'a ok long b');
    refused(await draft('function onBar() {\n  return 1 +* 2\n}'), 'lab.code_failed', 'line 2');
    expect((await fetch(`${lab.url}/ready`)).status).toBe(200);
  });

  it('code that breaks in the middle of a test fails that test alone, and the try counts', async () => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
    const strategyId = await mine.strategy({
      from: 'code',
      text: 'let n = 0; function onBar() { if (++n > 50) nothing.here }',
      settings: CODE_SETTINGS,
    });
    const r = await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
    expect(r.body).toMatchObject({
      state: 'failed',
      failure: { code: 'lab.code_failed', detail: expect.stringContaining('line 1: ReferenceError') },
      tryNumber: 1,
      money: null,
    });
    // One counted try must not call out what a thousand uncounted ones on the side found.
    const secret =
      "let n = 0; function onBar() { if (++n > 50) { const e = new Error('the best was 11,49'); e.name = 'the best was 11,49'; e.stack = 'strategy.js:114901'; throw e; } }";
    const tells = await mine.strategy({ from: 'code', text: secret, settings: CODE_SETTINGS });
    const told = await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId: tells, money: '1000', costs: COSTS });
    expect(told.body.failure.detail).toMatch(/^an error\./);
    const good = await mine.strategy({ from: 'words', text: WORDS });
    expect((await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId: good, money: '1000', costs: COSTS })).body.state).toBe('done');
    await mine.stop();
  });

  it('a cheat that reaches for later candles finds none, and what it does stays honest', async () => {
    const mine = await start();
    const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
    // Everything a cheat could look into: the history it is given, its context, every global.
    const cheat = `let seen = 0;
function onBar(bar, ctx) {
  seen += 1;
  const later = ctx.history.filter((b) => b.time > bar.time).length + (ctx.history.length > seen ? 1 : 0);
  const loose = Object.getOwnPropertyNames(globalThis).filter((n) => Array.isArray(globalThis[n])).length;
  if (later > 0 || loose > 0) throw new Error('found ' + later + ' later candles and ' + loose + ' loose lists');
  return bar.close > bar.open ? 'long' : 'flat';
}`;
    const strategyId = await mine.strategy({ from: 'code', text: cheat, settings: CODE_SETTINGS });
    const r = await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
    expect(r.body.failure).toBeNull();
    expect(r.body.trust.checks.find((c: { name: string }) => c.name === 'no_looking_ahead').state).toBe('good');
    await mine.stop();
  });
});
