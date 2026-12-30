import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { pretendFrontDoor } from '@intafaced/feature-test-kit';
import { marketReplySchema } from '@intafaced/strategy-lab-contract';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { CODE_SETTINGS, COSTS, WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, door, http, labDatabase, until } from '../support/stack.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const candles = randomCandles(8, 60 * 24 + 5, HOUR, START).map(rowOf);
const PERIOD = { name: 'first', coin: 'BTC', interval: '1h', from: '2026-01-01', to: '2026-03-02' };
let market: Market;
let lab: Lab;
const env = (): Record<string, string> => ({ LAB_HISTORY_URL: market.url });
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    candles,
    hourly(START, START + 60 * 24 * HOUR, () => '0.00001'),
    START + 60 * 24 * HOUR + 1_000_000,
  ).start();
  lab = new Lab(await labDatabase(inject('postgres')), env());
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});

describe('strange input is refused, never an accident', () => {
  const settings = CODE_SETTINGS;
  const cross = (depth: number): string => (depth === 0 ? 'close' : `ta.cross(math.abs(${cross(depth - 1)}), open) ? 1 : 0`);
  const drafts: [string, Record<string, unknown>][] = [
    ['a null character', { from: 'words', text: `${WORDS}\u0000` }],
    ['half a character', { from: 'code', text: 'function onBar() {} // \ud800', settings }],
    ['a null character in a name', { from: 'words', name: 'a\u0000b', text: WORDS }],
    [
      'thousands of brackets in Pine',
      { from: 'pine', text: `//@version=5\nstrategy("x")\nx = ${'('.repeat(9_000)}close${')'.repeat(9_000)}`, settings },
    ],
    ['thousands of levels in the format', { from: 'format', text: `${'{"not":'.repeat(2_800)}1${'}'.repeat(2_800)}` }],
    [
      'an expression that doubles itself forty times',
      { from: 'pine', text: `//@version=5\nstrategy("x")\nstrategy.entry("L", strategy.long, when=${cross(40)} > 0)`, settings },
    ],
    [
      'a thousand branches',
      {
        from: 'pine',
        text: `//@version=5\nstrategy("x")\n${Array.from({ length: 280 }, (_, i) => `${i ? 'else ' : ''}if close > ${i}\n    strategy.entry("L", strategy.long)`).join('\n')}`,
        settings,
      },
    ],
    ['far too much text', { from: 'words', text: 'buy '.repeat(6_000) }],
    ['no text', { from: 'words', text: '' }],
    ['a number as text', { from: 'words', text: 5 }],
    ['a field nobody knows', { from: 'words', text: WORDS, admin: true }],
  ];
  it.each(drafts)('%s', async (_what, body) => {
    const began = Date.now();
    const r = await lab.post('/v1/drafts', body);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(400);
    expect(r.body.error).toMatch(/^lab\./);
    expect(Date.now() - began).toBeLessThan(5_000);
  });

  it('ids, amounts and costs that make no sense', async () => {
    const strategyId = await lab.strategy({ from: 'words', text: WORDS });
    const { ideaId } = (await lab.post('/v1/ideas', PERIOD)).body;
    const ask = (change: Record<string, unknown>, idea = ideaId) =>
      lab.post(`/v1/ideas/${idea}/tests`, { strategyId, money: '1000', costs: COSTS, ...change });
    for (const [change, idea] of [
      [{}, 'nonsense'],
      [{}, "x'; DROP TABLE tests; --"],
      [{ strategyId: 'nonsense' }, ideaId],
      [{ money: '0' }, ideaId],
      [{ money: '-5' }, ideaId],
      [{ money: '1e9' }, ideaId],
      [{ money: '999999999999' }, ideaId],
      [{ costs: { ...COSTS, venueFeeBps: '100000' } }, ideaId],
      [{ costs: { ...COSTS, delayMs: 3_600_000 } }, ideaId],
      [{ costs: { ...COSTS, delayMs: 1.5 } }, ideaId],
    ] as const) {
      const r = await ask(change, encodeURIComponent(idea));
      expect(r.status, JSON.stringify([change, idea, r.body])).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect((await lab.get('/v1/ideas')).body.ideas[0].tries.thisIdea).toBe(0);
    // A name is only a name, whatever is in it.
    const odd = await lab.post('/v1/ideas', { ...PERIOD, name: '<img src=x onerror=alert(1)>', withoutHeldBack: true, to: '2026-02-01' });
    expect(odd.status).toBe(200);
  });

  it('one account cannot take everything', async () => {
    const small = new Lab(await labDatabase(inject('postgres')), {
      ...env(),
      LAB_DRAFTS_PER_HOUR: '3',
      LAB_IDEAS_PER_HOUR: '1',
      LAB_TESTS_PER_HOUR: '2',
    });
    await small.start();
    for (let i = 0; i < 3; i += 1)
      expect((await small.post('/v1/drafts', { from: 'words', text: WORDS.replace('3%', `${i + 2}%`) })).status).toBe(200);
    // Not `lab.busy`: no test of theirs is running, so there is nothing to wait for but the hour.
    const full = { error: 'lab.hour_full', waitSeconds: expect.any(Number) };
    expect((await small.post('/v1/drafts', { from: 'words', text: WORDS })).body).toMatchObject(full);
    expect((await small.post('/v1/ideas', PERIOD)).status).toBe(200);
    const second = () => small.post('/v1/ideas', { ...PERIOD, name: 'two' });
    expect((await second()).body).toMatchObject(full);
    // The wait it names is the one that ends it.
    await small.sql((sql) => sql`UPDATE ideas SET created_at = now() - interval '50 minutes'`);
    const { waitSeconds } = (await second()).body;
    expect(waitSeconds).toBeGreaterThan(590);
    expect(waitSeconds).toBeLessThanOrEqual(600);
    await small.sql((sql) => sql`UPDATE ideas SET created_at = created_at - make_interval(secs => ${waitSeconds})`);
    expect((await second()).status).toBe(200);
    // Another account is not held up by it.
    expect((await small.post('/v1/drafts', { from: 'words', text: WORDS }, 'ben')).status).toBe(200);
    await small.stop();
  });
});

describe('the past is read once, for everybody', () => {
  const count = (what: string): number => market.asked.filter((q) => q === what).length;
  it('and what we have stays when the exchange has gone', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    market.asked = [];
    // Two people at the same moment, over the same days.
    const both = await Promise.all(['anna', 'ben'].map((person) => mine.post('/v1/ideas', PERIOD, person)));
    for (const r of both) expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(both[0]?.body.test.data).toEqual(both[1]?.body.test.data);
    expect(count('candles BTC')).toBe(1);
    const rates = count('funding BTC');
    // A shorter period lies inside what is there.
    expect(
      (await mine.post('/v1/ideas', { ...PERIOD, name: 'part', from: '2026-01-10', withoutHeldBack: true, to: '2026-02-12' })).status,
    ).toBe(200);
    expect([count('candles BTC'), count('funding BTC')]).toEqual([1, rates]);
    // Everything is still there after a restart, and is not asked for again.
    await mine.proc?.kill();
    await mine.start();
    expect((await mine.post('/v1/ideas', PERIOD, 'carl')).body.test.data).toEqual(both[0]?.body.test.data);
    expect(count('candles BTC')).toBe(1);
    await mine.stop();
  });

  it('a long read tells people to come back, and goes on without them', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    market.slowMs = 7_500;
    try {
      const began = Date.now();
      const first = await mine.post('/v1/ideas', PERIOD);
      expect(first.body.error).toBe('lab.collecting');
      // The front door gives up after 15 seconds.
      expect(Date.now() - began).toBeLessThan(14_000);
      // First it looks when the coin began. From then on it knows how much is left.
      const next = await until('it says how long', async () => {
        const { body } = await mine.post('/v1/ideas', PERIOD);
        return body.waitSeconds !== undefined && body;
      });
      // 60 days of rates at the pace it starts with, or already at the one it has measured.
      expect(next.waitSeconds).toBeGreaterThanOrEqual(5);
      expect(next.waitSeconds).toBeLessThanOrEqual(75);
      expect(next.detail).toMatch(/It takes about \d+ seconds more/);
      await until('it is all there', async () => (await mine.post('/v1/ideas', PERIOD)).status === 200, 60_000);
    } finally {
      market.slowMs = 0;
      await mine.stop();
    }
  });

  it('never promises a shorter wait than the one that is behind you', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    const short = { ...PERIOD, to: '2026-01-10', withoutHeldBack: true };
    // The day the coin began is known, so what follows is about the rates alone: 217 hours, which should take 11 seconds.
    await mine.get('/v1/markets/BTC');
    market.slowRatesMs = 17_000;
    try {
      const said: number[] = [];
      const done = await until('it is there', async () => {
        const { status, body } = await mine.post('/v1/ideas', short);
        if (body.waitSeconds !== undefined) said.push(body.waitSeconds);
        return status === 200;
      });
      expect([done, said[0], said.length]).toEqual([true, 11, 2]);
      expect(said[1]).toBeGreaterThanOrEqual(12);
    } finally {
      market.slowRatesMs = 0;
      await mine.stop();
    }
  });

  it('counts all that somebody asked for, also while a shorter stretch is on its way for somebody else', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    await mine.get('/v1/markets/BTC');
    market.slowRatesMs = 17_000;
    market.asked = [];
    try {
      const short = mine.post('/v1/ideas', { ...PERIOD, to: '2026-01-10', withoutHeldBack: true }, 'anna');
      await until('hers is on its way', async () => count('funding BTC') > 0);
      const { body } = await mine.post('/v1/ideas', PERIOD, 'ben');
      expect((await short).body.waitSeconds).toBeLessThanOrEqual(15);
      // 60 days of hourly rates, and not the 9 that are being fetched for Anna.
      expect(body.waitSeconds).toBeGreaterThanOrEqual(60);
    } finally {
      market.slowRatesMs = 0;
      await mine.stop();
    }
  });

  it('a coin nobody asked for yet says before the yes how long it takes, and what is here says nothing', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    const draft = async () => (await mine.post('/v1/drafts', { from: 'words', text: WORDS })).body;
    const rare = await draft();
    // 60 days of hourly rates.
    expect(rare.waitSeconds).toBe(72);
    expect(rare.notes.at(-1).why).toBe(
      'Not all past prices of BTC are here yet. The first test usually waits 1 to 3 minutes for them, and only once.',
    );
    const [from, to] = [START, START + 5_000 * HOUR];
    await mine.sql(async (sql) => {
      await sql`INSERT INTO candles_known (network, coin, span_ms, from_ms, to_ms) VALUES ('pretend', 'BTC', ${HOUR}, ${from}, ${to})`;
      await sql`INSERT INTO funding_known (network, coin, from_ms, to_ms) VALUES ('pretend', 'BTC', ${from}, ${to})`;
    });
    const known = await draft();
    expect([known.waitSeconds, known.notes.length, known.hash]).toEqual([0, rare.notes.length - 1, rare.hash]);
    await mine.stop();
  });

  it('the coins most people ask for are there before anybody asks, and one that cannot be read holds up none of the others', async () => {
    const start = Date.UTC(2026, 0, 1);
    const long = randomCandles(9, 5_100, HOUR, start).map(rowOf);
    const busy = await new Market('BTC', '1h', long, new Map(), start + 5_050 * HOUR).start();
    const mine = new Lab(await labDatabase(inject('postgres')), { ...env(), LAB_HISTORY_URL: busy.url, LAB_READY_COINS: 'GONE,BTC' });
    await mine.start();
    try {
      const kept = () => mine.sql((sql) => sql`SELECT (to_ms - from_ms) / ${HOUR} AS hours FROM candles_known WHERE coin = 'BTC'`);
      await until('BTC is there', async () => Number((await kept())[0]?.hours) > 4_900);
      await until(
        'its funding too',
        async () => (await mine.sql((sql) => sql`SELECT 1 FROM funding_known WHERE coin = 'BTC'`)).length === 1,
      );
      const before = busy.asked.filter((q) => q === 'candles BTC').length;
      const idea = await mine.post('/v1/ideas', { ...PERIOD, from: '2026-03-01', to: '2026-06-01' });
      expect(idea.status, JSON.stringify(idea.body)).toBe(200);
      // The two more are for the candles of 4 hours and of days, which this market does not have.
      expect(busy.asked.filter((q) => q === 'candles BTC').length - before).toBeLessThanOrEqual(2);
    } finally {
      await mine.stop();
      busy.stop();
    }
  });

  it('whoever waits for a coin goes before what is read ahead', async () => {
    const start = Date.UTC(2026, 0, 1);
    const [span, now] = [3_000, start + 3_000 * HOUR + 1_000_000];
    const long = randomCandles(9, span + 1, HOUR, start).map(rowOf);
    const busy = await new Market(
      'BTC',
      '1h',
      long,
      hourly(start, start + span * HOUR, () => '0.00001'),
      now,
    ).start();
    busy.others.set('ETH', long);
    busy.slowRatesMs = 1_000;
    const mine = new Lab(await labDatabase(inject('postgres')), { ...env(), LAB_HISTORY_URL: busy.url, LAB_READY_COINS: 'BTC' });
    await mine.start();
    try {
      // When it began, and the first page of all its rates.
      await until('BTC is being read ahead', async () => busy.asked.filter((q) => q === 'funding BTC').length >= 2);
      const idea = { ...PERIOD, coin: 'ETH', to: '2026-05-01', withoutHeldBack: true };
      const there = await until('ETH is there', async () => {
        const reply = await mine.post('/v1/ideas', idea);
        return reply.status === 200 && reply;
      });
      expect(there.body.test.data.candles).toBe(120 * 24);
      const rates = busy.asked.filter((q) => q.startsWith('funding '));
      const [first, last] = [rates.indexOf('funding ETH'), rates.lastIndexOf('funding ETH')];
      expect(last - first).toBeGreaterThanOrEqual(6);
      expect(rates.slice(first, last).filter((q) => q === 'funding BTC').length).toBeLessThanOrEqual(1);
      // And when nobody waits any more, it goes on by itself.
      await until('BTC is there too', async () => {
        const [known] = await mine.sql((sql) => sql`SELECT (to_ms - from_ms) / ${HOUR} AS hours FROM funding_known WHERE coin = 'BTC'`);
        return Number(known?.hours) >= span;
      });
    } finally {
      await mine.stop();
      busy.stop();
    }
  });

  it('a hole beside a period says no only to the period it lies in', async () => {
    const mine = new Lab(await labDatabase(inject('postgres')), env());
    await mine.start();
    const early = { ...PERIOD, name: 'early', to: '2026-01-15', withoutHeldBack: true };
    const late = { ...PERIOD, name: 'late', from: '2026-01-20', withoutHeldBack: true };
    expect((await mine.post('/v1/ideas', early)).status).toBe(200);
    market.missing.add(Date.UTC(2026, 0, 17));
    try {
      expect((await mine.post('/v1/ideas', late)).status).toBe(200);
      const across = await mine.post('/v1/ideas', { ...PERIOD, name: 'across', withoutHeldBack: true });
      expect([across.body.error, across.body.detail]).toEqual(['lab.candles_missing', expect.stringContaining('2026-01-17T00:00:00.000Z')]);
      // The hole was not kept: once the exchange has the candle, so do we.
      market.missing.clear();
      expect((await mine.post('/v1/ideas', { ...PERIOD, name: 'across', withoutHeldBack: true })).status).toBe(200);
    } finally {
      market.missing.clear();
      await mine.stop();
    }
  });

  it('what a trader needs before the first test comes with where it is from', async () => {
    const { body, status } = await lab.get('/v1/markets/BTC');
    expect(status, JSON.stringify(body)).toBe(200);
    expect(marketReplySchema.parse(body)).toMatchObject({
      coin: 'BTC',
      sizeDecimals: 5,
      venueFeeBps: '4.5',
      appFeeBps: '2',
      appFeeLabel: 'TEST',
    });
    expect((await lab.get('/v1/markets/NOPE')).body.error).toBe('lab.market_unknown');
  });
});

describe('only who is signed in, and only what is theirs', () => {
  it('ben can neither read, test nor confirm anything of anna, by any way in', async () => {
    const draft = (await lab.post('/v1/drafts', { from: 'words', text: WORDS.replace('3%', '7%') })).body;
    const strategyId = await lab.strategy({ from: 'words', text: WORDS });
    const { ideaId } = (await lab.post('/v1/ideas', { ...PERIOD, name: 'hers', withoutHeldBack: true, to: '2026-01-25' })).body;
    const body = { strategyId, money: '1000', costs: COSTS };
    const { testId } = (await lab.post(`/v1/ideas/${ideaId}/tests`, body)).body;
    const everything = (): Promise<unknown> =>
      lab.sql(
        (sql) =>
          sql`SELECT (SELECT count(*)::int FROM strategies) AS s, (SELECT count(*)::int FROM tests) AS t, (SELECT count(*)::int FROM ideas) AS i, (SELECT count(*)::int FROM seen_days) AS d`,
      );
    const before = await everything();
    const tries: [string, Promise<{ status: number; body: { error?: string } }>][] = [
      ['confirms', lab.post(`/v1/drafts/${draft.draftId}/confirm`, { hash: draft.hash }, 'ben')],
      ['tests', lab.post(`/v1/ideas/${ideaId}/tests`, body, 'ben')],
      ['opens what is held back', lab.post(`/v1/ideas/${ideaId}/final`, body, 'ben')],
      ['takes it to another market', lab.post(`/v1/tests/${testId}/markets`, { coin: 'ETH', costs: COSTS }, 'ben')],
      ['deletes', lab.post(`/v1/ideas/${ideaId}/delete`, {}, 'ben')],
      ['reads the test', lab.get(`/v1/tests/${testId}`, 'ben')],
      ['reads the list', lab.get(`/v1/ideas/${ideaId}/tests`, 'ben')],
      ['reads the markets', lab.get(`/v1/tests/${testId}/markets`, 'ben')],
    ];
    for (const [what, asked] of tries) {
      const { status, body: said } = await asked;
      expect([what, status, said.error]).toEqual([what, 404, 'lab.not_found']);
    }
    // With an idea of his own, her strategy still is not his.
    const own = (await lab.post('/v1/ideas', { ...PERIOD, name: 'his', withoutHeldBack: true, to: '2026-01-25' }, 'ben')).body;
    expect((await lab.post(`/v1/ideas/${own.ideaId}/tests`, body, 'ben')).body.error).toBe('lab.not_found');
    expect((await lab.get('/v1/strategies', 'ben')).body.strategies).toEqual([]);
    expect(await everything()).toEqual([
      { ...(before as [{ s: number; t: number; i: number; d: number }])[0], i: expect.any(Number), d: expect.any(Number) },
    ]);
    // Her own tries are not counted in his.
    expect((await lab.get('/v1/ideas', 'ben')).body.ideas[0].tries.thisMarket).toBe(0);
    // And she still can.
    expect((await lab.get(`/v1/tests/${testId}`)).body.testId).toBe(testId);
  });

  it('nobody gets in with a statement the front door did not sign', async () => {
    const paths = ['/v1/ideas', '/v1/strategies', '/v1/markets/BTC'];
    const real = door.says('anna');
    const strange = pretendFrontDoor().says('anna');
    const changed = Object.fromEntries(Object.entries(real).map(([k, v]) => [k, k === 'x-intafaced-region' ? v : `${v.slice(0, -2)}AA`]));
    const callers: [string, Record<string, string>][] = [
      ['nothing', {}],
      ['strange', strange],
      ['changed', changed],
      ['unsigned', { 'x-intafaced-principal': door.account('anna') }],
      ['key', { 'x-api-key': 'x' }],
    ];
    for (const path of paths)
      for (const [what, headers] of callers) {
        const r = await http(lab.url, 'GET', path, undefined, headers);
        expect([what, path, r.status, r.body.error]).toEqual([what, path, 401, 'lab.sign_in']);
      }
    // And nothing was made for them.
    expect(
      await lab.sql((sql) => sql`SELECT 1 FROM accounts WHERE id <> ALL(${['anna', 'ben'].map((p) => door.account(p))}::uuid[])`),
    ).toHaveLength(0);
  });
});

describe('settings that would be dangerous', () => {
  const boots = async (extra: Record<string, string>): Promise<string> => {
    const mine = new Lab(await labDatabase(inject('postgres')), { ...env(), ...extra });
    const failed = await mine.start().then(
      () => 'it started',
      (error: unknown) => String(error),
    );
    await until('it ended', async () => mine.proc?.alive === false || failed === 'it started');
    await mine.stop();
    return failed;
  };
  it('it asks only a program on this machine, needs the front door, and freezes in tests only', async () => {
    const cases: [Record<string, string>, string][] = [
      [{ LAB_HISTORY_URL: '' }, 'lab.history_unset'],
      [{ LAB_HISTORY_URL: 'https://prices.example' }, 'lab.history_not_here'],
      [{ LAB_HISTORY_URL: 'http://127.0.0.1.evil.example:80' }, 'lab.history_not_here'],
      [{ EDGE_PRINCIPAL_PUBLIC_KEY: '' }, 'EDGE_PRINCIPAL_PUBLIC_KEY'],
      [{ LAB_APP_FEE_LABEL: '' }, 'lab.app_fee_incomplete'],
      [{ APP_ENV: 'dev', LAB_STOP_AT: 'test-stored' }, 'lab.test_setting_outside_test'],
    ];
    const said = await Promise.all(cases.map(([extra]) => boots(extra)));
    cases.forEach(([, why], i) => expect(said[i]).toContain(why));
  });
});
