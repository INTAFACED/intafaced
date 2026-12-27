import { expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { ADDRESS, FakeExchange, order, position, usdc, type Moment } from './fake-exchange.testkit.js';
import { AddressReader } from './index.js';

const free = () => ({
  room: vi.fn(async (_weight: number, _turn: string) => undefined),
  spent: vi.fn(),
  held: vi.fn(),
  quiet: vi.fn(async (_turn: string) => undefined),
  said: vi.fn((_messages: number) => undefined),
});
const reading = (...moments: Moment[]) => {
  const exchange = new FakeExchange(moments);
  const allowance = free();
  return { exchange, allowance, reader: new AddressReader({ ...exchange, allowance }) };
};

it('reads until two readings agree: the first one mixed two prices, and its dollars would have been wrong', async () => {
  const later = [position({ positionValue: '10100.0', unrealizedPnl: '1100.0' })];
  const { exchange, reader } = reading(
    // the price moved after the positions were sent and before the coins were
    { open: [position()], coins: [usdc('6100.0')] },
    { open: later, coins: [usdc('6100.0')] },
    { open: later, coins: [usdc('6100.0')] },
  );
  const account = await reader.account(ADDRESS);
  expect(account.steady).toBe(true);
  expect(account.money).toBe('together');
  expect(account.atMs).toBe(5_002);
  expect(formatAmount(account.lists[0]!.positions[0]!.profit)).toBe('1100');
  expect(exchange.said.filter(({ method }) => method === 'subscribe')).toHaveLength(18);
  // all that was subscribed is given back, and the connection ends with the last reading
  expect(exchange.said.filter(({ method }) => method === 'unsubscribe')).toHaveLength(18);
  expect(exchange.open).toBe(0);
  // Nothing about the account itself was asked for, so it cost the prices nothing.
  expect(exchange.asked.map(({ body }) => body.type)).toEqual(['allPerpMetas']);
});

it('asks how an account keeps its money only when the live line does not say it', async () => {
  const { exchange, reader } = reading({ coins: [usdc('5.0')] });
  exchange.money = null;
  expect((await reader.account(ADDRESS)).money).toBe('by list');
  expect(exchange.asked.map(({ body }) => body.type)).toContain('userAbstraction');
});

it('of an account that never stands still the last reading counts, and it says so', async () => {
  let size = 1;
  const exchange = new FakeExchange(Array.from({ length: 50 }, () => ({ coins: [usdc(String(size++))] })));
  let now = 0;
  const reader = new AddressReader({ ...exchange, allowance: free(), clock: () => (now += 500) });
  const { steady, coins } = await reader.account(ADDRESS);
  expect(steady).toBe(false);
  expect(coins).toHaveLength(1);
});

it('says that the exchange does not answer, waits when it was asked too often, and names no address', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const silent = reading().reader.account(ADDRESS);
    const said = expect(silent).rejects.toMatchObject({ code: 'down', message: expect.not.stringContaining(ADDRESS) });
    await vi.advanceTimersByTimeAsync(10_000);
    await said;
  } finally {
    vi.useRealTimers();
  }
  const busy = reading({});
  busy.exchange.refusals.push(429, 429, 429, 429);
  await expect(busy.reader.account(ADDRESS)).rejects.toMatchObject({ code: 'down', message: expect.not.stringContaining(ADDRESS) });
  expect(busy.allowance.held).toHaveBeenCalled();
  const strange = reading({ open: [position({ szi: 'much' })] });
  await expect(strange.reader.account(ADDRESS)).rejects.toMatchObject({ code: 'unreadable' });
});

// Catches: messages the exchange counts and we don't, and the search for accounts to lend taking the room of somebody who waits for their own.
it('counts every message it sends, and the search for accounts waits alone and asks for no trades', async () => {
  const { exchange, allowance, reader } = reading({ open: [position()], orders: [order({ coin: 'ETH' })], coins: [usdc('6100.0')] });
  exchange.trades = { fills: [], slices: [] };
  const counted = () => allowance.said.mock.calls.reduce((all, [messages]) => all + messages, 0);
  let room: () => void = () => undefined;
  const later = new Promise<undefined>((ready) => (room = () => ready(undefined)));
  allowance.quiet.mockImplementation((turn) => (turn === 'past' ? later : Promise.resolve(undefined)));

  const searched = reader.account(ADDRESS, { turn: 'past' });
  const own = await reader.account(ADDRESS);
  expect(own.newest).toBeDefined();
  expect(counted()).toBe(exchange.said.length);

  const before = exchange.said.length;
  room();
  const found = await searched;
  expect(found.newest).toBeUndefined();
  expect(found.lists).toEqual(own.lists);
  const asked = new Set(exchange.said.slice(before).map(({ subscription }) => subscription.type));
  expect(['userFills', 'userTwapSliceFills', 'userFundings'].filter((type) => asked.has(type))).toEqual([]);
  expect(counted()).toBe(exchange.said.length);
});

it('two people who paste the same address get one reading', async () => {
  const { exchange, reader } = reading({ coins: [usdc('5.0')] });
  const [one, two] = await Promise.all([reader.account(ADDRESS), reader.account(ADDRESS)]);
  expect(one).toBe(two);
  expect(exchange.urls).toHaveLength(1);
});

it('tells every kind of order apart, and an exit from the entry it hangs on', async () => {
  const stop = { orderType: 'Stop Market', isTrigger: true, triggerPx: '90000.0', side: 'A' };
  const { reader } = reading({
    orders: [
      order({ children: [order({ ...stop, oid: 8, reduceOnly: true })] }),
      order({ ...stop, oid: 8, reduceOnly: true }),
      order({ ...stop, oid: 9, sz: '0.0', isPositionTpsl: true, reduceOnly: true }),
      order({ oid: 10, orderType: 'Take Profit Limit', isTrigger: true, triggerPx: '99000.0' }),
      order({ oid: 11, orderType: 'Something New', isTrigger: true, triggerPx: '1.0' }),
      order({ oid: 12, coin: 'ETH' }),
    ],
    sliced: [[4, { coin: 'BTC', side: 'B', sz: '3.0', executedSz: '1.0' }]],
  });
  const { orders, sliced, leverage } = await reader.account(ADDRESS);
  expect(orders.map(({ id, kind, limit, behind, wholePosition }) => [id, kind, limit, behind, wholePosition])).toEqual([
    ['7', 'limit', true, null, false],
    ['8', 'stop', false, '7', false],
    ['9', 'stop', false, null, true],
    ['10', 'target', true, null, false],
    ['11', 'unknown', false, null, false],
    ['12', 'limit', true, null, false],
  ]);
  expect(sliced.map(({ coin, left }) => [coin, formatAmount(left)])).toEqual([['BTC', '2']]);
  expect(leverage.get('ETH')).toEqual({ leverage: 3, isolated: true });
});

// Catches: "Your BTC long has no auto-sell" about an account whose stop is number 101 of its orders (#19580).
it('says that orders may be missing once the exchange named as many as it ever names, and counts no exit inside an entry as one', async () => {
  const some = (many: number) => Array.from({ length: many }, (_, i) => order({ oid: 1_000 + i }));
  const cut = async (orders: Moment['orders']) => (await reading({ open: [position()], orders }).reader.account(ADDRESS)).ordersCut;
  const inside = order({
    oid: 1,
    children: [order({ oid: 2, orderType: 'Stop Market', isTrigger: true, triggerPx: '90000.0', side: 'A' })],
  });
  expect(await cut(some(100))).toBe(true);
  expect(await cut([...some(98), inside])).toBe(false);
  expect(await cut([])).toBe(false);
});

it('says whose account a trading key trades for, and which other accounts somebody has', async () => {
  const { exchange, reader } = reading({});
  exchange.answers['userRole'] = { role: 'agent', data: { user: ADDRESS } };
  exchange.answers['subAccounts'] = [{ name: 'second', subAccountUser: ADDRESS, master: ADDRESS }];
  expect(await reader.role(ADDRESS)).toEqual({ is: 'trading key', of: ADDRESS });
  expect(await reader.others(ADDRESS)).toEqual([{ name: 'second', address: ADDRESS }]);
  exchange.answers['userRole'] = { role: 'missing' };
  exchange.answers['subAccounts'] = null;
  expect(await reader.role(ADDRESS)).toEqual({ is: 'never used' });
  expect(await reader.others(ADDRESS)).toEqual([]);
});

// Catches: an order worked off in slices is told in a list of its own, so without it every trade after one begins with a size nobody bought.
it('tells every fill from the moment on at which both lists are whole, and counts what long lists cost', async () => {
  const usual = { coin: 'BTC', side: 'B', px: '100.0', sz: '1.0', startPosition: '0.0', dir: 'Open Long', closedPnl: '0.0', crossed: true };
  const fill = (n: number, time: number, extra: object = {}) => ({
    ...usual,
    fee: '0.01',
    feeToken: 'USDC',
    tid: n,
    oid: n,
    time,
    ...extra,
  });
  const { exchange, allowance, reader } = reading();
  // the newest first, as the exchange sends them, and full: older ones may be missing
  exchange.answers.userFills = Array.from({ length: 2_000 }, (_, i) => fill(i, 9_000 - i));
  exchange.answers.userTwapSliceFills = [
    { twapId: 1, fill: fill(5_001, 8_500, { side: 'A', dir: 'Close Long', closedPnl: '3.5' }) },
    // theirs was closed by force, and in the other one they were on the other side of somebody's
    { twapId: 1, fill: fill(5_002, 8_600, { liquidation: { liquidatedUser: ADDRESS, markPx: '99.0', method: 'market' } }) },
    { twapId: 1, fill: fill(5_003, 8_700, { liquidation: { liquidatedUser: `0x${'7'.repeat(40)}`, markPx: '99.0', method: 'market' } }) },
    { twapId: 1, fill: fill(5_000, 6_000) },
  ];
  const { fromMs, lines } = await reader.fills(ADDRESS);
  expect(fromMs).toBe(7_002);
  expect(lines).toHaveLength(2_002);
  expect(lines.filter((one) => one.liquidates).map(({ id }) => id)).toEqual(['5002']);
  expect(lines.map(({ atMs }) => atMs)).toEqual(lines.map(({ atMs }) => atMs).sort((a, b) => a - b));
  expect(lines.find(({ id }) => id === '5001')).toMatchObject({ side: 'sell', made: 3_500_000_000_000_000_000n });
  // both are asked at once: a question costs 20, and every twenty lines of its answer one more
  expect(allowance.room.mock.calls).toEqual([
    [20, 'past'],
    [20, 'past'],
  ]);
  expect(allowance.spent.mock.calls).toEqual([
    [100, 'past'],
    [1, 'past'],
  ]);
});

// Catches: the third person in a minute waiting 31 to 57 s to see their own last trade (measured, 27 Dec 2026). A stretch told as whole that lacks a
// trade of the other list. And an account that nobody can see because one of its trades can't be read.
it('the newest trades come with the account, cost no question, and say from when on nothing is missing', async () => {
  const usual = { coin: 'BTC', side: 'B', px: '100.0', sz: '1.0', startPosition: '0.0', dir: 'Open Long', closedPnl: '0.0', crossed: true };
  const fill = (time: number, px = usual.px) => ({ ...usual, px, fee: '0.01', feeToken: 'USDC', tid: time, oid: time, time });
  const { exchange, allowance, reader } = reading({ open: [position()], coins: [usdc('6100.0')] });
  type Fill = ReturnType<typeof fill>;
  const sliced = (one: Fill) => ({ twapId: 1, fill: one });
  const newest = async (fills: Fill[], slices: Fill[]) => {
    exchange.trades = { fills, slices: slices.map(sliced) };
    const { newest: told, lists } = await reader.account(ADDRESS);
    expect(lists[0]!.positions).toHaveLength(1);
    return told;
  };
  const both = async (fills: Fill[], slices: Fill[]) => {
    const { fromMs, lines } = AddressReader.together((await newest(fills, slices))!);
    return { fromMs, lines: lines.map(({ atMs }) => atMs) };
  };
  const three = [fill(1_000), fill(2_000), fill(3_000)];
  // Each list is cut somewhere among the trades of its first moment.
  expect(await both(three, [])).toEqual({ fromMs: 1_001, lines: [2_000, 3_000] });
  expect(await both(three, [fill(2_000), fill(2_500)])).toEqual({ fromMs: 2_001, lines: [2_500, 3_000] });
  expect(await newest([...three, fill(4_000, 'much')], [])).toBeUndefined();
  expect(exchange.asked.map(({ body }) => body.type)).toEqual(['allPerpMetas']);

  // Whoever knows that nothing was worked off in slices doesn't pay for asking.
  exchange.answers.userFills = three.toReversed();
  exchange.answers.userTwapSliceFills = [fill(2_500), fill(2_000), fill(500)].map(sliced);
  const next = vi.fn((_soFar: object) => 'past' as const);
  const whole = async (slices: Fill[]) => {
    allowance.room.mockClear();
    const anew = new AddressReader({ ...exchange, allowance });
    const { fromMs, lines } = await anew.fills(ADDRESS, 'person', { newest: await newest(three, slices), next });
    return { fromMs, lines: lines.map(({ atMs }) => atMs), asked: allowance.room.mock.calls };
  };
  expect(await whole([])).toEqual({ fromMs: null, lines: [1_000, 2_000, 3_000], asked: [[20, 'person']] });
  expect(next).not.toHaveBeenCalled();
  // Else the second list comes behind the first, and what both say so far is told in between.
  expect(await whole([fill(2_000), fill(2_500)])).toEqual({
    fromMs: null,
    lines: [500, 1_000, 2_000, 2_000, 2_500, 3_000],
    asked: [
      [20, 'person'],
      [20, 'past'],
    ],
  });
  const soFar = [expect.objectContaining({ atMs: 2_500 }), expect.objectContaining({ atMs: 3_000 })];
  expect(next.mock.calls).toEqual([[{ fromMs: 2_001, lines: soFar }]]);
});

// Catches: somebody's newest trade missing at the end of a list that says nothing is missing in it.
it('tells the newest trades once, and again when something was traded in between', async () => {
  const fill = { coin: 'BTC', side: 'B', px: '100.0', sz: '1.0', startPosition: '0.0', dir: 'Open Long', closedPnl: '0.0', crossed: true };
  const at = (time: number) => ({ ...fill, fee: '0.01', feeToken: 'USDC', tid: time, oid: time, time });
  const moments = [{ coins: [usdc('5.0')] }, { coins: [usdc('6.0')] }, { coins: [usdc('6.0')] }];
  const { exchange, reader } = reading(...moments);
  exchange.trades = { fills: [at(1_000), at(2_000)], slices: [] };
  exchange.traded = { round: 0, fill: at(3_000) };
  const { newest } = await reader.account(ADDRESS);
  expect(newest!.fills.lines.map(({ atMs }) => atMs)).toEqual([1_000, 2_000, 3_000]);
  expect(newest!.slices).toEqual({ fromMs: null, lines: [] });
  const asked = (type: string) => exchange.said.filter((one) => one.method === 'subscribe' && one.subscription.type === type).length;
  expect([asked('webData3'), asked('userFills'), asked('userTwapSliceFills')]).toEqual([3, 2, 1]);

  // Traded while the last reading was told: the list lacks it, so nothing is told of any.
  exchange.traded = { round: 2, fill: at(4_000) };
  exchange.paid = [{ time: 1_500, coin: 'BTC', usdc: '-0.12', szi: '0.1', fundingRate: '0.0000125', nSamples: null }];
  const late = await reader.account(ADDRESS);
  expect([late.steady, late.newest]).toEqual([true, undefined]);
  // What was paid comes too, and its first moment may be cut.
  const amounts = late.paid!.lines.map(({ coin, amount, atMs }) => [coin, formatAmount(amount), atMs]);
  expect([late.paid!.fromMs, amounts]).toEqual([1_501, [['BTC', '-0.12', 1_500]]]);
});

// Catches: a list with a hole, or without its end, for whoever looks second at an account that went on trading. Then a sum is wrong and nobody sees it.
it('what was read of its trades a moment ago serves again, exactly when nothing can be missing in between', async () => {
  let seed = 5;
  const pick = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
  const seen = { again: 0, one: 0, anew: 0 };
  for (let run = 0; run < 300; run += 1) {
    const { exchange, allowance, reader } = reading({ coins: [usdc('5.0')] });
    const all: Record<'fills' | 'slices', NonNullable<FakeExchange['trades']>['fills'][number][]> = { fills: [], slices: [] };
    const when: number[] = [];
    let now = 1_000;
    // Now and then two of them in the same moment.
    const trade = (of: 'fills' | 'slices', count: number) => {
      for (let i = 0; i < count; i += 1) {
        const [time, tid] = [(now += pick(3)), when.push(now) - 1];
        const row = { coin: 'BTC', side: 'B', px: '100.0', sz: '1.0', startPosition: '0.0', dir: 'Open Long', closedPnl: '0.0', crossed: true };
        const fill = { ...row, fee: '0.01', feeToken: 'USDC', tid, oid: tid, time };
        all[of].push(of === 'fills' ? fill : { twapId: 1, fill });
      }
      now += 1;
      exchange.trades = { fills: all.fills.slice(-30), slices: all.slices.slice(-30) };
      exchange.answers.userFills = all.fills.slice(-2_000).toReversed();
      exchange.answers.userTwapSliceFills = all.slices.slice(-2_000).toReversed();
    };
    const next = vi.fn((_soFar: object) => 'person' as const);
    const reads = async (one: AddressReader, turn: 'person' | 'past' = 'person') => {
      const { newest } = await one.account(ADDRESS);
      const { fromMs, lines } = await one.fills(ADDRESS, turn, { newest, next });
      return { fromMs, lines: lines.map(({ id: name }) => name) };
    };
    // One in thirty is longer than what the exchange tells.
    trade('fills', run % 30 ? pick(80) : 2_000 + pick(80));
    trade('slices', pick(2) * pick(80));
    await reads(reader);
    trade('fills', pick(50));
    trade('slices', pick(2) * pick(50));
    allowance.room.mockClear();
    next.mockClear();
    const again = reader.hasTrades(ADDRESS);
    const second = await reads(reader, again ? 'past' : 'person');
    const asked = allowance.room.mock.calls.length;
    // What is asked after all is somebody's own question: each takes its place among those who wait, and nothing else takes one.
    expect(allowance.room.mock.calls.map(([, turn]) => turn)).toEqual(Array.from({ length: asked }, () => 'person'));
    expect(next).toHaveBeenCalledTimes(again ? asked : Math.max(0, asked - 1));
    seen[asked === 0 ? 'again' : asked === 1 ? 'one' : 'anew'] += 1;
    const { lines } = await reads(new AddressReader({ ...exchange, allowance: free() }));
    expect(second.lines.slice(-lines.length || undefined)).toEqual(lines);
    const since = when.flatMap((time, tid) => (time >= (second.fromMs ?? 0) ? [String(tid)] : []));
    expect(second.lines.toSorted((a, b) => Number(a) - Number(b))).toEqual(since);
  }
  expect(Math.min(seen.again, seen.one, seen.anew)).toBeGreaterThan(20);
});

// Catches: somebody waiting ten seconds and more for trades that are here, because the minute has no room for what they cost (measured, 27 Dec 2026).
// And a search, or a list that goes on, no longer waiting for it, so that many of them take more than their share.
it('hands the trades over as soon as they are here and still counts what they cost. What goes on asking waits for room first', async () => {
  const { exchange, allowance, reader } = reading();
  exchange.answers.userFills = Array.from({ length: 2_000 }, (_, i) => ({
    coin: 'BTC',
    side: 'B',
    px: '100.0',
    sz: '1.0',
    startPosition: '0.0',
    dir: 'Open Long',
    closedPnl: '0.0',
    crossed: true,
    fee: '0.01',
    feeToken: 'USDC',
    tid: i,
    oid: i,
    time: 9_000 - i,
  }));
  exchange.answers.userTwapSliceFills = [];
  exchange.answers.userFunding = Array.from({ length: 499 }, (_, i) => ({
    time: i,
    delta: { coin: 'BTC', szi: '0.1', fundingRate: '0.0000125', usdc: '-0.12' },
  }));
  let makeRoom = (): void => undefined;
  const room = new Promise<undefined>((go) => (makeRoom = () => go(undefined)));
  // a full minute: a question still fits, what its answer cost doesn't
  allowance.room.mockImplementation(async (weight) => (weight > 20 ? room : undefined));
  expect((await reader.fills(ADDRESS, 'person')).lines).toHaveLength(1_999);
  // it is spent already, so it counts from now on
  expect(allowance.spent.mock.calls).toEqual([[100, 'person']]);

  const waits = [reader.fills(ADDRESS, 'replay'), reader.funding(ADDRESS, { fromMs: 0, untilMs: 9_000 }, 'person')];
  const done = vi.fn();
  for (const one of waits) void one.then(done);
  await vi.waitFor(() => expect(allowance.room.mock.calls.filter(([weight]) => weight > 20)).toHaveLength(2));
  await new Promise((go) => setImmediate(go));
  expect(done).not.toHaveBeenCalled();
  makeRoom();
  await Promise.all(waits);
});

// Catches: the funding of one stretch of time told with a hole in it, or with hours of another one, so that a sum is wrong and nobody sees it.
it('tells the funding of a stretch of time whole, in as many answers as it takes, or says that it can’t', async () => {
  const { exchange, allowance, reader } = reading();
  const HOUR = 3_600_000;
  const every = Array.from({ length: 1_200 }, (_, i) => i * HOUR);
  Object.defineProperty(exchange.answers, 'userFunding', {
    get: () => {
      const { startTime = 0, endTime = 0 } = exchange.asked.at(-1)!.body;
      const told = every.filter((time) => time >= startTime && time <= endTime).slice(0, 500);
      return told.map((time) => ({ time, delta: { coin: 'BTC', szi: '0.1', fundingRate: '0.0000125', usdc: '-0.12' } }));
    },
  });
  const span = { fromMs: 100 * HOUR, untilMs: 1_150 * HOUR };
  const lines = await reader.funding(ADDRESS, span, 'person');
  expect(lines?.map(({ atMs }) => atMs)).toEqual(every.filter((time) => time >= span.fromMs && time <= span.untilMs));
  expect(exchange.asked).toHaveLength(3);
  expect(new Set(allowance.room.mock.calls.map(([, turn]) => turn))).toEqual(new Set(['person']));

  every.splice(0, every.length, ...Array.from({ length: 7_000 }, (_, i) => i));
  expect(await reader.funding(ADDRESS, { fromMs: 0, untilMs: 7_000 })).toBeNull();
});

// Catches: daily-aggregated Hyperliquid funding rows losing nSamples in address-reader so copied accounts cannot attribute opening-day funding.
it('preserves nSamples >= 2 on daily-aggregated funding rows and omits samples on hourly or 1-sample rows', async () => {
  const { exchange, reader } = reading();
  const day1 = Date.parse('2026-11-10T00:00:00.000Z');
  const day2 = day1 + 86_400_000;
  const day3 = day2 + 86_400_000;
  exchange.answers.userFunding = [
    { time: day1, delta: { coin: 'BTC', szi: '0.5', fundingRate: '0.0001', usdc: '-1.4', nSamples: 7 } },
    { time: day2, delta: { coin: 'BTC', szi: '0.5', fundingRate: '0.0001', usdc: '-4.8', nSamples: 24 } },
    { time: day3, delta: { coin: 'BTC', szi: '0.5', fundingRate: '0.0001', usdc: '-0.2', nSamples: 1 } },
    { time: day3 + 3_600_000, delta: { coin: 'BTC', szi: '0.5', fundingRate: '0.0001', usdc: '-0.2', nSamples: null } },
    { time: day3 + 7_200_000, delta: { coin: 'BTC', szi: '0.5', fundingRate: '0.0001', usdc: '-0.2' } },
  ];
  const lines = await reader.funding(ADDRESS, { fromMs: day1, untilMs: day3 + 7_200_000 });
  expect(lines?.map((row) => [row.atMs, row.samples, 'samples' in row])).toEqual([
    [day1, 7, true],
    [day2, 24, true],
    [day3, undefined, false],
    [day3 + 3_600_000, undefined, false],
    [day3 + 7_200_000, undefined, false],
  ]);
});

// Catches: money that came or left there told wrong, or a kind nobody knows passed over, so that the line of an earlier day is off by it.
it('tells what came and left with its fee, and is whole only behind a kind it does not know', async () => {
  const other = `0x${'cd'.repeat(20)}`;
  const { exchange, reader } = reading();
  const move = (time: number, delta: Record<string, string | number | boolean>) => ({
    time,
    hash: `0x${String(time).padStart(64, '0')}`,
    delta,
  });
  const send = { type: 'send', sourceDex: 'spot', destinationDex: 'spot', fee: '0.0', nativeTokenFee: '0.0', feeToken: '' };
  exchange.answers['userNonFundingLedgerUpdates'] = [
    move(1_000, { type: 'deposit', usdc: '500.0' }),
    move(2_000, { type: 'somethingNew', usdc: '7.0' }),
    move(3_000, { type: 'withdraw', usdc: '99.0', nonce: 2_500_000, fee: '1.0' }),
    move(4_000, {
      ...send,
      user: ADDRESS,
      destination: other,
      token: 'USDC',
      amount: '20.0',
      usdcValue: '20.0',
      nativeTokenFee: '0.00004',
    }),
    move(5_000, { ...send, user: other, destination: ADDRESS, token: 'HYPE', amount: '2.0', usdcValue: '120.0' }),
    move(6_000, { ...send, user: ADDRESS, destination: ADDRESS, token: 'USDC', amount: '9.0', usdcValue: '9.0' }),
    move(7_000, { type: 'internalTransfer', usdc: '1000.0', user: other, destination: ADDRESS, fee: '1.0' }),
    move(8_000, { type: 'cStakingTransfer', token: 'HYPE', amount: '1.5', isDeposit: true }),
    move(9_000, { type: 'accountClassTransfer', usdc: '40.0', toPerp: true }),
    move(9_500, { type: 'vaultWithdraw', vault: other, user: ADDRESS, requestedUsd: '50.0', netWithdrawnUsd: '49.0' }),
  ];
  const { fromMs, lines } = await reader.moves(ADDRESS, 500);
  expect(fromMs).toBe(2_001);
  expect(
    lines.map((one) => [one.what, one.coin, formatAmount(one.amount), formatAmount(one.fee), one.feeCoin, formatAmount(one.worth)]),
  ).toEqual([
    ['withdrawal', 'USDC', '-99', '1', 'USDC', '-100'],
    ['transfer', 'USDC', '-20', '0.00004', 'HYPE', '-20'],
    ['transfer', 'HYPE', '2', '0', 'USDC', '120'],
    ['transfer', 'USDC', '999', '0', 'USDC', '999'],
    ['staking', 'HYPE', '-1.5', '0', 'USDC', '0'],
    ['vault', 'USDC', '49', '0', 'USDC', '0'],
  ]);
});

// Catches: a paid request allowance, which the exchange's own profit already counts, cutting off every older move or being told as money that left.
it('passes over a paid request allowance and keeps what is older, but still stops at a kind it does not know', async () => {
  const { exchange, reader } = reading();
  const move = (time: number, type: string) => ({ time, hash: `0x${String(time).padStart(64, '0')}`, delta: { type, usdc: '10.0' } });
  const told = async (type: string) => {
    exchange.answers['userNonFundingLedgerUpdates'] = [move(1_000, 'deposit'), move(2_000, type), move(3_000, 'deposit')];
    const { fromMs, lines } = await reader.moves(ADDRESS, 500);
    return { fromMs, at: lines.map(({ atMs }) => atMs) };
  };
  expect(await told('reserveRequestWeight')).toEqual({ fromMs: 500, at: [1_000, 3_000] });
  expect(await told('somethingNew')).toEqual({ fromMs: 2_001, at: [3_000] });
});

// Catches: one balance that nobody knows refusing the whole account, with all its trades (a tester, 25 Dec 2026).
it('reads everything else of an account that holds something without a number, and what a side of a prediction market is worth', async () => {
  const { exchange, reader } = reading({
    open: [position()],
    coins: [usdc('6100.0'), { coin: '+14881', total: '293.0', hold: '0.0' }, { coin: 'WHAT', total: '5.0', hold: '0.0' }],
    orders: [order({ coin: '#14881', limitPx: '0.4' })],
  });
  const side = 100_014_881;
  const { coins, lists, orders } = await reader.account(ADDRESS);
  expect(coins.map(({ token, name }) => [token, name])).toEqual([
    [0, 'USDC'],
    [side, '+14881'],
    [null, 'WHAT'],
  ]);
  expect([lists[0]?.positions.length, orders.length]).toEqual([1, 1]);
  const pair = { name: '@107', tokens: [150, 0] };
  exchange.answers['spotMetaAndAssetCtxs'] = [
    { tokens: [{ name: 'HYPE', index: 150 }], universe: [pair] },
    [
      { coin: '@107', markPx: '60.5' },
      { coin: '#14881', markPx: '0.9135' },
    ],
  ];
  const { prices, pairs } = await reader.coins();
  expect([150, side, 151].map((token) => prices.get(token)).map((price) => price && formatAmount(price))).toEqual([
    '60.5',
    '0.9135',
    undefined,
  ]);
  expect(pairs.get('#14881')).toEqual({ token: side, paidIn: 0 });
});

// Catches: an account told $89,968 too low, and the difference called vaults and staking, because one of its coins trades only against another dollar.
it('prices a coin that has no pair for dollars by the coin it does trade against, as the exchange’s own total does', async () => {
  const { exchange, reader } = reading();
  exchange.answers['spotMetaAndAssetCtxs'] = [
    {
      tokens: [
        { name: 'USDC', index: 0 },
        { name: 'AXL', index: 300 },
        { name: 'USDH', index: 360 },
        { name: 'LOST', index: 301 },
        { name: 'NOPRICE', index: 302 },
      ],
      universe: [
        { name: '@252', tokens: [300, 360] },
        { name: '@230', tokens: [360, 0] },
        { name: '@400', tokens: [301, 302] },
      ],
    },
    [
      { coin: '@252', markPx: '0.057843' },
      { coin: '@230', markPx: '0.99411' },
      { coin: '@400', markPx: '5' },
    ],
  ];
  const { prices } = await reader.coins();
  expect([360, 300, 301, 302].map((token) => prices.get(token)).map((price) => price && formatAmount(price))).toEqual([
    '0.99411',
    '0.05750230473',
    undefined,
    undefined,
  ]);
});

// Catches: every account refused for an hour, because the exchange opened a market list after its lists were asked.
it('asks for the market lists again when somebody trades on one that is new, and passes over a new one nobody uses', async () => {
  const [all, empty] = [new FakeExchange([]).answers.allPerpMetas as object[], { universe: [], collateralToken: 0 }];
  const unused = reading({ open: [position()], coins: [usdc('6100.0')] });
  unused.exchange.answers.allPerpMetas = [all[0], empty] as never;
  expect((await unused.reader.account(ADDRESS)).lists.map(({ list }) => list)).toEqual(['']);
  const used = reading({ elsewhere: [position({ coin: 'xyz:TSLA' })], coins: [usdc('6100.0')] });
  let asked = 0;
  Object.defineProperty(used.exchange.answers, 'allPerpMetas', { get: () => (++asked === 1 ? [all[0]] : all) });
  expect((await used.reader.account(ADDRESS)).lists.map(({ list, positions }) => [list, positions.length])).toEqual([
    ['', 0],
    ['xyz', 1],
  ]);
  expect(asked).toBe(2);
});

// Catches: a line that begins thirty days ago for an account that is there since twelve (a tester, 25 Dec 2026).
it('the record begins on the account’s own first day, and an older one keeps every day it has', async () => {
  const DAY = 86_400_000;
  const drawn = (worth: [number, string][]) => ({
    accountValueHistory: worth.map(([day, value]) => [day * DAY, value]),
    pnlHistory: worth.map(([day]) => [day * DAY, '0.0']),
    vlm: '0.0',
  });
  const told = async (month: ReturnType<typeof drawn>, all: ReturnType<typeof drawn>) => {
    const { exchange, reader } = reading();
    const last = drawn([[100, '7.0']]);
    exchange.answers['portfolio'] = [
      ['day', last],
      ['week', last],
      ['month', month],
      ['allTime', all],
      ...['perpDay', 'perpWeek', 'perpMonth', 'perpAllTime'].map((name) => [name, last]),
    ] as never;
    return (await reader.record(ADDRESS)).points.map(({ atMs, worth }) => [atMs / DAY, formatAmount(worth)]);
  };
  const [first, now] = [
    [88, '5.0'],
    [100, '7.0'],
  ] as [number, string][];
  // the exchange's own first point stands an hour before the first money
  const young = await told(drawn([[70, '0.0'], first!, now!]), drawn([[87.75, '0.0'], first!, now!]));
  expect(young).toEqual([
    [87.75, '0'],
    [88, '5'],
    [100, '7'],
  ]);
  // this one was empty on the day the month begins, and that day is a part of its line
  const old = await told(drawn([[70, '0.0'], first!, now!]), drawn([[38, '0.0'], [39, '3.0'], [66, '1.0'], first!, now!]));
  expect(old.map(([day]) => day)).toEqual([38, 39, 66, 70, 88, 100]);
});

// Catches: HTTP position snapshots dropping builder dexes (e.g. xyz:TSLA) or non-USDC collateral tokens, or replay lookups borrowing live priority.
it('reads perp positions across main and builder market lists over HTTP and tracks fillsByTime truncation', async () => {
  const { exchange, allowance, reader } = reading();
  Object.defineProperty(exchange.answers, 'clearinghouseState', {
    get: () => {
      const asked = exchange.asked.at(-1)?.body;
      if (asked?.dex === 'xyz') {
        return { time: 9_000, marginSummary: { accountValue: '500.0' }, assetPositions: [position({ coin: 'xyz:TSLA', szi: '2.0' })] };
      }
      return { time: 9_000, marginSummary: { accountValue: '6000.0' }, assetPositions: [position({ coin: 'BTC', szi: '0.1' })] };
    },
  });
  const lists = await reader.positions(ADDRESS, 'replay');
  expect(lists.map((l) => [l.list, l.token, l.positions.map((p) => p.coin)])).toEqual([
    ['', 0, ['BTC']],
    ['xyz', 0, ['xyz:TSLA']],
  ]);
  expect(new Set(allowance.room.mock.calls.map(([, turn]) => turn))).toEqual(new Set(['replay']));

  // Ascending by-time fills sharing the same millisecond keep their exact `before` chain (never reversed), including across TWAP slices.
  const usual = { coin: 'BTC', side: 'B', px: '100.0', sz: '1.0', startPosition: '0.0', dir: 'Open Long', closedPnl: '0.0', crossed: true };
  exchange.answers.userFillsByTime = [
    {
      ...usual,
      side: 'A',
      sz: '4.0',
      startPosition: '10.0',
      dir: 'Close Long',
      fee: '0.01',
      feeToken: 'USDC',
      tid: 101,
      oid: 101,
      time: 10_000,
    },
    {
      ...usual,
      side: 'A',
      sz: '3.0',
      startPosition: '6.0',
      dir: 'Close Long',
      fee: '0.01',
      feeToken: 'USDC',
      tid: 102,
      oid: 102,
      time: 10_000,
    },
  ];
  exchange.answers.userTwapSliceFillsByTime = [
    {
      twapId: 1,
      fill: {
        ...usual,
        side: 'A',
        sz: '3.0',
        startPosition: '3.0',
        dir: 'Close Long',
        fee: '0.01',
        feeToken: 'USDC',
        tid: 103,
        oid: 103,
        time: 10_000,
      },
    },
  ];
  const sameMs = await reader.fillsByTime(ADDRESS, { fromMs: 1_000 }, { turn: 'replay' });
  expect(sameMs.truncated).toBe(false);
  expect(sameMs.lines.map((f) => [f.id, formatAmount(f.before), formatAmount(f.size)])).toEqual([
    ['101', '10', '4'],
    ['102', '6', '3'],
    ['103', '3', '3'],
  ]);

  // Truncation triggers when an ascending by-time list hits the 2,000-row cap.
  exchange.answers.userFillsByTime = Array.from({ length: 2_000 }, (_, i) => ({
    ...usual,
    fee: '0.01',
    feeToken: 'USDC',
    tid: i,
    oid: i,
    time: 1_000 + i,
  }));
  exchange.answers.userTwapSliceFillsByTime = [];
  const win = await reader.fillsByTime(ADDRESS, { fromMs: 1_000, untilMs: 20_000 }, { turn: 'replay' });
  expect(win.truncated).toBe(true);
  expect(win.lines).toHaveLength(2_000);
});

// Catches: HTTP money/spot/states/marginMoves miscomputing margin cash effects for accountClassTransfer, send, vaults, staking, or withdrawals.
it('reads account mode, spot balances, targeted dex states, and exact margin-pool deltas for every ledger update type', async () => {
  const other = `0x${'cd'.repeat(20)}`;
  const { exchange, allowance, reader } = reading();
  exchange.answers.userAbstraction = 'unifiedAccount';
  exchange.answers.spotClearinghouseState = {
    balances: [
      usdc('12345.67'),
      { coin: 'HYPE', token: 150, total: '50.0', hold: '0.0' },
      { coin: 'ZERO', token: 9, total: '0.0', hold: '0.0' },
    ],
  };
  Object.defineProperty(exchange.answers, 'clearinghouseState', {
    get: () => {
      const asked = exchange.asked.at(-1)?.body;
      if (asked?.dex === 'xyz') {
        return { time: 9_100, marginSummary: { accountValue: '500.0' }, assetPositions: [position({ coin: 'xyz:TSLA', szi: '2.0' })] };
      }
      return { time: 9_000, marginSummary: { accountValue: '6000.0' }, assetPositions: [position({ coin: 'BTC', szi: '0.1' })] };
    },
  });

  expect(await reader.money(ADDRESS, 'replay')).toBe('together');
  const spot = await reader.spot(ADDRESS, 'replay');
  expect(spot.map((c) => [c.token, c.name, formatAmount(c.total)])).toEqual([
    [0, 'USDC', '12345.67'],
    [150, 'HYPE', '50'],
  ]);
  const mainOnly = await reader.states(ADDRESS, [''], { turn: 'replay' });
  expect(mainOnly.map((l) => [l.list, l.atMs, formatAmount(l.worth)])).toEqual([['', 9_000, '6000']]);
  expect(new Set(allowance.room.mock.calls.map(([, turn]) => turn))).toEqual(new Set(['replay']));

  const move = (time: number, delta: Record<string, string | number | boolean>) => ({
    time,
    hash: `0x${String(time).padStart(64, '0')}`,
    delta,
  });
  exchange.answers.userNonFundingLedgerUpdates = [
    move(10_000, { type: 'deposit', usdc: '500.0' }),
    move(20_000, { type: 'withdraw', usdc: '99.0', fee: '1.0', nonce: 15_000_000 }),
    move(30_000, { type: 'accountClassTransfer', usdc: '40.0', toPerp: true }),
    move(31_000, { type: 'accountClassTransfer', usdc: '15.0', toPerp: false }),
    move(40_000, { type: 'cStakingTransfer', token: 'HYPE', amount: '25.0', isDeposit: true }),
    move(50_000, { type: 'vaultDeposit', vault: other, usdc: '1000.0' }),
    move(51_000, { type: 'vaultWithdraw', vault: other, user: ADDRESS, requestedUsd: '500.0', netWithdrawnUsd: '490.0' }),
    move(52_000, { type: 'vaultCreate', vault: other, usdc: '100.0', fee: '100.0' }),
    move(60_000, {
      type: 'send',
      user: ADDRESS,
      destination: other,
      sourceDex: '',
      destinationDex: 'xyz',
      token: 'USDC',
      amount: '400.0',
      fee: '0.5',
      feeToken: 'USDC',
    }),
    move(61_000, {
      type: 'send',
      user: ADDRESS,
      destination: ADDRESS,
      sourceDex: 'spot',
      destinationDex: 'xyz',
      token: 'USDC',
      amount: '250.0',
      fee: '0.0',
      feeToken: '',
    }),
    move(70_000, {
      type: 'spotTransfer',
      user: other,
      destination: ADDRESS,
      token: 'USDC',
      amount: '300.0',
      fee: '0.0',
      feeToken: '',
    }),
    move(80_000, { type: 'internalTransfer', user: other, destination: ADDRESS, usdc: '1000.0', fee: '1.0' }),
    move(90_000, { type: 'liquidation', liquidatedNtlPos: '5000.0' }),
    move(91_000, { type: 'futureUnknown', usdc: '7.0' }),
  ];

  const rows = await reader.marginMoves(ADDRESS, 0, { turn: 'replay' });
  expect(
    rows?.map((r) => [
      r.kind,
      r.perpDelta === null ? null : formatAmount(r.perpDelta),
      r.unifiedDelta === null ? null : formatAmount(r.unifiedDelta),
      r.dexDeltas?.xyz ? formatAmount(r.dexDeltas.xyz) : null,
    ]),
  ).toEqual([
    ['deposit', '500', '500', null],
    ['withdraw', '-100', '-100', null],
    ['accountClassTransfer', '40', '0', null],
    ['accountClassTransfer', '-15', '0', null],
    ['cStakingTransfer', '0', '0', null],
    ['vaultDeposit', '-1000', '-1000', null],
    ['vaultWithdraw', '490', '490', null],
    ['vaultCreate', '-200', '-200', null],
    ['send', '-400.5', '-400.5', null],
    ['send', '0', '0', '250'],
    ['spotTransfer', '0', '300', null],
    ['internalTransfer', '999', '999', null],
    ['liquidation', null, null, null],
    ['futureUnknown', null, null, null],
  ]);
});
