import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { parseAmount } from '@intafaced/money-math';
import { marketsReplySchema, testReplySchema, type MarketsReply } from '@intafaced/strategy-lab-contract';
import { rowOf, type CandleRow } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { COSTS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, labDatabase } from '../support/stack.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const DAYS = 100;
const series = (seed: number) => randomCandles(seed, DAYS * 24 + 5, HOUR, START).map(rowOf);
/** What is stored of an account's doings. */
const stored = (l: Lab) =>
  l.sql(
    (sql) =>
      sql`SELECT (SELECT count(*)::int FROM drafts) AS drafts, (SELECT count(*)::int FROM strategies) AS strategies, (SELECT count(*)::int FROM ideas) AS ideas, (SELECT count(*)::int FROM seen_days) AS days, (SELECT count(*)::int FROM tests) AS tests`,
  );
/** A lab of its own on a market where BTC and ETH do the same. */
async function twins(
  candles: CandleRow[],
  work: (lab: Lab, market: Market) => Promise<void>,
  env: Record<string, string> = {},
): Promise<void> {
  const its = await new Market(
    'BTC',
    '1h',
    candles,
    hourly(START, START + DAYS * 24 * HOUR, () => '0'),
    START + DAYS * 24 * HOUR + 1_000_000,
  ).start();
  its.others.set('ETH', candles);
  const own = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: its.url, ...env });
  await own.start();
  try {
    await work(own, its);
  } finally {
    await own.stop();
    its.stop();
  }
}
const PERIOD = { name: 'first', coin: 'BTC', interval: '1h', from: '2026-01-01', to: '2026-04-11' };

let market: Market;
let lab: Lab;
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    series(42),
    hourly(START, START + DAYS * 24 * HOUR, () => '0.0000125'),
    START + DAYS * 24 * HOUR + 1_000_000,
  ).start();
  // The same prices under another name, so the two must count as one market.
  market.others.set('ETH', series(42));
  lab = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});

describe('the same strategy on other markets', () => {
  it('is a counted try there, over the same days, and the lab leaves no market out', async () => {
    const { ideaId } = (await lab.post('/v1/ideas', PERIOD)).body;
    const strategyId = await lab.strategy({ from: 'words', text: WORDS });
    const first = testReplySchema.parse((await lab.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS })).body);
    const joint = async (testId: string): Promise<MarketsReply> =>
      marketsReplySchema.parse((await lab.get(`/v1/tests/${testId}/markets`)).body);
    const alone = await joint(first.testId);
    expect(alone.markets.map((m) => m.coin)).toEqual(['BTC']);
    expect(alone.together.likeSeparate).toBeNull();

    const there = await lab.post(`/v1/tests/${first.testId}/markets`, { coin: 'ETH', costs: COSTS });
    expect(there.status, JSON.stringify(there.body)).toBe(200);
    const second = testReplySchema.parse(there.body);
    expect(second).toMatchObject({ state: 'done', kind: 'try', tryNumber: 1, from: first.from, to: first.to });
    expect(second.data.candles).toBe(first.data.candles);
    // Cheaper costs there are another try, and the worse one stands.
    const cheap = testReplySchema.parse(
      (await lab.post(`/v1/tests/${first.testId}/markets`, { coin: 'ETH', costs: { ...COSTS, spreadBps: '0', slippageBps: '0' } })).body,
    );
    expect(cheap.tryNumber).toBe(2);
    expect(Number(cheap.money?.net)).toBeGreaterThan(Number(second.money?.net));

    for (const from of [first.testId, second.testId]) {
      const m = await joint(from);
      expect(m.markets.map((x) => [x.coin, x.testId])).toEqual([
        ['BTC', first.testId],
        ['ETH', second.testId],
      ]);
      expect(parseAmount(m.together.net)).toBe(parseAmount(first.money?.net ?? '') + parseAmount(second.money?.net ?? ''));
      expect(m.together).toMatchObject({ start: '2000', likeSeparate: '1.0' });
      expect(m.says.join(' ')).not.toMatch(/will (earn|make|profit|return)|guarantee|expected (return|profit)|safe|recommend/i);
    }
    // Those days of the other market are seen now, and the count there is not hidden.
    expect((await lab.post('/v1/ideas', { ...PERIOD, coin: 'ETH', to: '2026-03-12' })).body.error).toBe('lab.held_back_seen');
    expect((await lab.post('/v1/ideas', { ...PERIOD, coin: 'ETH', from: '2026-02-01', to: '2026-04-11' })).body.tries.thisMarket).toBe(2);
  });

  // Catches: a test that shows small losses at a stop which the exchange, closing the trade by force long before it, would never let happen.
  it('tests no stop that would not hold in a market, says so, and leaves nothing behind', async () => {
    await twins(series(42), async (mine, its) => {
      const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
      const strategyId = await mine.strategy({ from: 'words', text: WORDS });
      const ask = { strategyId, money: '1000', costs: COSTS };
      its.widestStops.set('BTC', '2.9');
      await mine.stop();
      await mine.start();
      const before = await stored(mine);
      const no = await mine.post(`/v1/ideas/${ideaId}/tests`, ask);
      expect([no.status, no.body.error]).toEqual([400, 'lab.stop_too_wide']);
      expect(no.body.problems).toEqual([{ line: null, text: '', why: 'on BTC a stop holds up to 2.9%' }]);
      expect(await stored(mine)).toEqual(before);
      // Their stop is 3% away.
      its.widestStops.set('BTC', '3');
      its.widestStops.set('ETH', '2.9');
      await mine.stop();
      await mine.start();
      const { testId } = testReplySchema.parse((await mine.post(`/v1/ideas/${ideaId}/tests`, ask)).body);
      const there = await mine.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS });
      expect(there.body.error).toBe('lab.stop_too_wide');
    });
  });

  it('refuses the same market, an unknown one, and days another idea still holds back', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
    await mine.start();
    try {
      const { ideaId } = (await mine.post('/v1/ideas', { ...PERIOD, withoutHeldBack: true, to: '2026-03-12' })).body;
      expect((await mine.post('/v1/ideas', { ...PERIOD, coin: 'ETH', to: '2026-03-12' })).body.heldBack.state).toBe('closed');
      const strategyId = await mine.strategy({ from: 'words', text: WORDS });
      const { testId } = (await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS })).body;
      const there = async (coin: string) => (await mine.post(`/v1/tests/${testId}/markets`, { coin, costs: COSTS })).body.error;
      const before = await stored(mine);
      expect(await there('BTC')).toBe('lab.input_invalid');
      expect(await there('NOSUCH')).toBe('lab.market_unknown');
      expect(await there('ETH')).toBe('lab.held_back_protected');
      market.down = true;
      expect(await there('SOL')).toMatch(/^lab\.(source_down|market_unknown)$/);
      market.down = false;
      // A no leaves nothing behind: no draft, no strategy, no idea and no seen day.
      expect(await stored(mine)).toEqual(before);
    } finally {
      market.down = false;
      await mine.stop();
    }
  });

  it('a no that comes only when everything is read leaves nothing either', async () => {
    await twins(
      series(42),
      async (mine) => {
        const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
        // This uses up the one draft an hour.
        const strategyId = await mine.strategy({ from: 'words', text: WORDS });
        const { testId } = (await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS })).body;
        const before = await stored(mine);
        expect((await mine.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS })).body).toMatchObject({
          error: 'lab.hour_full',
          detail: expect.stringContaining('1 drafts an hour'),
        });
        expect(await stored(mine)).toEqual(before);
      },
      { LAB_DRAFTS_PER_HOUR: '1' },
    );
  });

  it('the same strategy tested there before is found, also when asked twice at once or when it was made another way', async () => {
    await twins(series(42), async (mine) => {
      const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
      const strategyId = await mine.strategy({ from: 'words', text: WORDS });
      const { testId } = (await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: COSTS })).body;
      // An older idea over the same days without this test, and then a younger one with it.
      const days = { ...PERIOD, coin: 'ETH', to: '2026-03-12', withoutHeldBack: true };
      await mine.post('/v1/ideas', { ...days, name: 'older' });
      const younger = (await mine.post('/v1/ideas', { ...days, name: 'younger' })).body.ideaId;
      const there = await mine.strategy({ from: 'words', text: WORDS.replace('BTC', 'ETH') });
      const known = (await mine.post(`/v1/ideas/${younger}/tests`, { strategyId: there, money: '1000', costs: COSTS })).body;
      const before = await stored(mine);
      const answers = await Promise.all([1, 2].map(() => mine.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS })));
      for (const r of answers) expect(r.body).toMatchObject({ testId: known.testId, repeated: true });
      expect(await stored(mine)).toEqual(before);
      // Other costs are another try, once.
      const both = await Promise.all(
        [1, 2].map(() => mine.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: { ...COSTS, slippageBps: '3' } })),
      );
      expect(new Set(both.map((r) => r.body.testId)).size).toBe(1);
      expect(await stored(mine)).toEqual([{ ...before[0], tests: (before[0]?.tests as number) + 1 }]);
    });
  });
});

describe('what they do together', () => {
  const FEW: typeof COSTS = { venueFeeBps: '4.5', spreadBps: '1', slippageBps: '1', delayMs: 0 };
  const settings = { coin: 'BTC', interval: '1h', size: { usd: '500' }, stopPercent: '10' };

  it('sees a fall that lasted two candles, and does not compare two trades with luck', async () => {
    const candles = Array.from({ length: DAYS * 24 + 5 }, (_, i): CandleRow => {
      const t = START + i * HOUR;
      if (i === 101) return [t, '100', '100', '55', '55', '1000'];
      if (i === 102) return [t, '55', '55', '55', '55', '1000'];
      if (i === 103) return [t, '55', '100', '55', '100', '1000'];
      const p = i % 7 === 0 ? '100.5' : '100';
      return [t, p, p, p, p, '1000'];
    });
    await twins(candles, async (mine) => {
      const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
      const text = `let n = 0; function onBar() { n += 1; if (n === 100 || n === 200) return 'long'; if (n === 106 || n === 204) return 'flat'; }`;
      const strategyId = await mine.strategy({
        from: 'code',
        text,
        settings: { ...settings, size: { percentOfMoney: '100' }, stopPercent: '50' },
      });
      const first = testReplySchema.parse((await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: FEW })).body);
      expect(Number(first.money?.deepestFallPercent)).toBeGreaterThan(45);
      // The picture keeps it too.
      expect(Math.min(...first.curve.map((p) => Number(p.money)))).toBeLessThan(560);
      await mine.post(`/v1/tests/${first.testId}/markets`, { coin: 'ETH', costs: FEW });
      const joint = marketsReplySchema.parse((await mine.get(`/v1/tests/${first.testId}/markets`)).body);
      expect(joint.together.deepestFallPercent).toBe(first.money?.deepestFallPercent);
      // Without a delay nobody trades, so neither the test nor all of them together may speak of a result after costs.
      expect(first.trust?.realCosts).toBe(false);
      expect(joint.says[0]).toMatch(/^Too few trades to say anything\. Without real costs it made money on/);
      expect(joint.together.worseIn100).toBeNull();
      expect(joint.says.join(' ')).toContain('too little here to compare with luck');
      const [kept] = await mine.sql((sql) => sql`SELECT jsonb_array_length(equity) AS n FROM tests WHERE id = ${first.testId}`);
      expect(kept?.n).toBe(first.data.candles);
      // A test from before the money was kept: not known, and said.
      await mine.sql((sql) => sql`UPDATE tests SET equity = NULL WHERE id = ${first.testId}`);
      const old = marketsReplySchema.parse((await mine.get(`/v1/tests/${first.testId}/markets`)).body);
      expect(old.together).toMatchObject({ deepestFallPercent: null, likeSeparate: null, worseIn100: null });
      expect(old.says.join(' ')).toContain('is not known');
    });
  });

  it('counts the tries on every market: what is luck on one is luck on two that do the same', async () => {
    const candles = Array.from({ length: DAYS * 24 + 5 }, (_, i): CandleRow => {
      const base = 100 + i * 0.08 + Math.sin(i / 5) * 1.5;
      const [o, c] = [base, base + 0.08 + Math.cos(i / 5) * 0.5];
      return [START + i * HOUR, o.toFixed(2), (Math.max(o, c) + 0.5).toFixed(2), (Math.min(o, c) - 0.5).toFixed(2), c.toFixed(2), '10000'];
    });
    await twins(candles, async (mine) => {
      const { ideaId } = (await mine.post('/v1/ideas', PERIOD)).body;
      const every = (n: number, until: number, side: string): string =>
        `let i = 0; function onBar() { const k = ++i % ${n}; return k === 1 ? '${side}' : k === ${until} ? 'flat' : undefined; }`;
      // Some win and some lose, so the tries differ a lot. The last one wins a little.
      let testId = '';
      for (const text of [
        every(20, 15, 'long'),
        every(20, 15, 'short'),
        every(30, 20, 'long'),
        every(30, 20, 'short'),
        every(10, 5, 'short'),
        every(36, 18, 'long'),
      ]) {
        const strategyId = await mine.strategy({ from: 'code', text, settings });
        testId = (await mine.post(`/v1/ideas/${ideaId}/tests`, { strategyId, money: '1000', costs: FEW })).body.testId;
      }
      const worse = async (): Promise<number | null> => (await mine.get(`/v1/tests/${testId}/markets`)).body.together.worseIn100;
      const alone = (await mine.get(`/v1/tests/${testId}`)).body;
      expect(Number(alone.money.net)).toBeGreaterThan(0);
      const said = Number(
        /(\d+) (?:of 100 worthless ideas|would have a best one)/.exec(
          alone.trust.checks.find((c: { name: string }) => c.name === 'tries').says,
        )?.[1],
      );
      expect(said).toBeLessThan(95);
      expect(await worse()).toBe(said);
      expect((await mine.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: FEW })).body.state).toBe('done');
      expect(await worse()).toBe(said);
    });
  });
});
