import { expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { ADDRESS, FakeExchange, order, position, usdc, type Moment } from './fake-exchange.testkit.js';
import { AddressReader } from './index.js';

const free = () => ({ room: vi.fn(async (_weight: number, _turn: string) => undefined), held: vi.fn() });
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
  expect(exchange.said.filter(({ method }) => method === 'subscribe')).toHaveLength(15);
  // all that was subscribed is given back, and the connection ends with the last reading
  expect(exchange.said.filter(({ method }) => method === 'unsubscribe')).toHaveLength(15);
  expect(exchange.open).toBe(0);
  // Nothing about the account itself was asked for, so it cost the prices nothing.
  expect(exchange.asked.map(({ body }) => body.type)).toEqual(['allPerpMetas']);
});

it('takes the entry and the liquidation price of a position as the exchange prints them', async () => {
  const at = async (more: Parameters<typeof position>[0]) =>
    (await reading({ open: [position(more)], coins: [usdc('6000.0')] }).reader.account(ADDRESS)).lists[0]!.positions[0]!;
  const told = await at({ entryPx: '90000.1', liquidationPx: '41464.1847616553' });
  expect([formatAmount(told.entry!), formatAmount(told.liquidation!)]).toEqual(['90000.1', '41464.1847616553']);
  expect((await at({ liquidationPx: null })).liquidation).toBeNull();
  expect(await at({})).not.toHaveProperty('liquidation');
});

it('reads what an account lent and owes, each with its interest', async () => {
  const { exchange, reader } = reading();
  const side = (value: string) => ({ basis: '1.0', value });
  exchange.answers.borrowLendUserState = {
    tokenToState: [
      [0, { borrow: side('741.21360735'), supply: side('0.0') }],
      [197, { borrow: side('0.0'), supply: side('0.0242645075') }],
      [360, { borrow: side('0.0'), supply: side('0.0') }],
    ],
  };
  const loans = await reader.loans(ADDRESS);
  expect(loans.map(({ token, total }) => [token, formatAmount(total)])).toEqual([
    [0, '-741.21360735'],
    [197, '0.0242645075'],
  ]);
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
  // Every person's account with more than 100 was named whole, up to 2,000.
  expect(await cut(some(171))).toBe(false);
  expect(await cut(some(2_000))).toBe(true);
  expect(await cut([])).toBe(false);
});

it('says whose account a trading key trades for, and which other accounts somebody has', async () => {
  const { exchange, reader } = reading({});
  exchange.answers['userRole'] = { role: 'agent', data: { user: ADDRESS } };
  exchange.answers['subAccounts'] = [{ name: 'second', subAccountUser: ADDRESS, master: ADDRESS }];
  expect(await reader.role(ADDRESS)).toEqual({ is: 'trading key', of: ADDRESS });
  expect(await reader.others(ADDRESS)).toEqual([{ name: 'second', address: ADDRESS }]);
  // The one with the most money first, whether it lies in futures or in dollars beside them, and none without any.
  const holding = (n: number, futures: string, dollars: string) => ({
    name: `s${n}`,
    subAccountUser: `0x${String(n).repeat(40)}`,
    master: ADDRESS,
    clearinghouseState: { marginSummary: { accountValue: futures } },
    spotState: {
      balances: [
        { coin: 'USDC', token: 0, total: dollars },
        { coin: 'MEME', token: 7, total: '900000000' },
      ],
    },
  });
  exchange.answers['subAccounts'] = [holding(1, '0.0', '0.0'), holding(2, '100.5', '0.0'), holding(3, '1.0', '2000.0')];
  expect(await reader.othersWithMoney(ADDRESS)).toEqual([3, 2].map((n) => `0x${String(n).repeat(40)}`));
  exchange.answers['userRole'] = { role: 'missing' };
  exchange.answers['subAccounts'] = null;
  expect(await reader.role(ADDRESS)).toEqual({ is: 'never used' });
  // Both have money and trades, and neither is simply somebody who trades.
  exchange.answers['userRole'] = { role: 'vault' };
  expect(await reader.role(ADDRESS)).toEqual({ is: 'vault' });
  exchange.answers['userRole'] = { role: 'subAccount', data: { master: ADDRESS } };
  expect(await reader.role(ADDRESS)).toEqual({ is: 'sub-account' });
  exchange.answers['userRole'] = { role: 'user' };
  expect(await reader.role(ADDRESS)).toEqual({ is: 'account' });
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
    [100, 'past'],
    [1, 'past'],
  ]);
});

// Catches: a few full answers about a trader's months that go far over their share, because what they cost was counted only afterwards.
it('sets aside the most a list can cost before it asks for the months of a trader, and gives back what it did not', async () => {
  const { exchange, allowance, reader } = reading();
  const gaveBack: number[] = [];
  allowance.room.mockImplementation((async () => (unused: number) => void gaveBack.push(unused)) as never);
  exchange.answers.userFills = [];
  exchange.answers.userTwapSliceFills = [];
  exchange.answers.userFunding = Array.from({ length: 30 }, (_, i) => ({
    time: i,
    delta: { coin: 'BTC', szi: '0.1', fundingRate: '0.0000125', usdc: '-0.12' },
  }));
  await reader.fills(ADDRESS, 'follow');
  await reader.funding(ADDRESS, { fromMs: 0, untilMs: 9_000 }, 'follow');
  expect(allowance.room.mock.calls).toEqual([
    [120, 'follow'],
    [120, 'follow'],
    [45, 'follow'],
  ]);
  expect(gaveBack).toEqual([100, 100, 23]);
  // The control: whoever sits in front of it still waits for the question alone.
  allowance.room.mockClear();
  await reader.funding(ADDRESS, { fromMs: 0, untilMs: 9_000 }, 'person');
  expect(allowance.room.mock.calls).toEqual([
    [20, 'person'],
    [2, 'person'],
  ]);
});

// Catches: every page of somebody's transfers still being asked for after the person who wanted them has gone.
it('stops asking for transfers when nobody wants them any more', async () => {
  const pages = async (leave: boolean): Promise<number> => {
    const { exchange, allowance, reader } = reading();
    const gone = new AbortController();
    // Every page is full, so there is always a next one.
    let from = 0;
    allowance.room.mockImplementation(async () => {
      exchange.answers.userNonFundingLedgerUpdates = Array.from({ length: 500 }, (_, i) => ({
        time: (from += 1),
        hash: `0x${from}`,
        delta: { type: 'deposit', usdc: '1.0', at: i },
      }));
      if (leave && allowance.room.mock.calls.length === 3) gone.abort();
      return undefined;
    });
    await reader.moves(ADDRESS, 0, { turn: 'follow', signal: gone.signal }).catch(() => undefined);
    return exchange.asked.length;
  };
  expect(await pages(false)).toBeGreaterThan(5);
  expect(await pages(true)).toBe(2);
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
  expect(allowance.room.mock.calls).toContainEqual([100, 'person']);

  const waits = [reader.fills(ADDRESS, 'replay'), reader.funding(ADDRESS, { fromMs: 0, untilMs: 9_000 }, 'person')];
  const done = vi.fn();
  for (const one of waits) void one.then(done);
  await vi.waitFor(() => expect(allowance.room.mock.calls.filter(([weight]) => weight > 20)).toHaveLength(3));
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
it('preserves nSamples on daily-aggregated funding rows and omits samples on hourly rows', async () => {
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
    [day3, 1, true],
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
    const { fromMs, lines, older = [] } = await reader.moves(ADDRESS, 500);
    return { fromMs, at: lines.map(({ atMs }) => atMs), older: older.map(({ atMs }) => atMs) };
  };
  expect(await told('reserveRequestWeight')).toEqual({ fromMs: 500, at: [1_000, 3_000], older: [] });
  expect(await told('somethingNew')).toEqual({ fromMs: 2_001, at: [3_000], older: [1_000] });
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

// Catches: an account of $318.96 told as $13,339.96, for 26,042 sides of predictions that nobody ever traded.
it('has no price for a side of a prediction market that nobody trades', async () => {
  const { exchange, reader } = reading();
  const start = { midPx: null, markPx: '0.5', prevDayPx: '0.0', dayNtlVlm: '0.0' };
  exchange.answers['spotMetaAndAssetCtxs'] = [
    { tokens: [{ name: 'HYPE', index: 150 }], universe: [{ name: '@107', tokens: [150, 0] }] },
    [
      { ...start, coin: '#912630' },
      { ...start, coin: '#912631', midPx: '0.5' },
      { ...start, coin: '#963270', markPx: '0.94225', prevDayPx: '0.88635', dayNtlVlm: '1337.3327' },
      { ...start, coin: '@107' },
    ],
  ];
  const { prices, pairs } = await reader.coins();
  const told = [100_912_630, 100_912_631, 100_963_270, 150].map((token) => prices.get(token));
  expect(told.map((price) => price && formatAmount(price))).toEqual([undefined, '0.5', '0.94225', '0.5']);
  expect(pairs.get('#912630')).toEqual({ token: 100_912_630, paidIn: 0 });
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

  // A slice after the last ordinary fill is no place to read on from: the ordinary fills in between were never told.
  exchange.answers.userTwapSliceFillsByTime = [{ fill: { ...usual, fee: '0.01', feeToken: 'USDC', tid: 9_999, oid: 9_999, time: 15_000 } }];
  const both = await reader.fillsByTime(ADDRESS, { fromMs: 1_000, untilMs: 20_000 }, { turn: 'replay' });
  expect(both.lines.at(-1)?.atMs).toBe(15_000);
  expect(both.wholeBeforeMs).toBe(2_999);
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

// Catches: a stop that never filled missing from what an account had at a minute, one that was set off without its price, or its end taken for its beginning.
it('reads what became of each order from the lines Hyperliquid keeps of it, after the ones that stand now', async () => {
  // External: the shape of `historicalOrders` as public accounts were answered on 27 Dec 2026. The numbers are ours.
  const stop = {
    coin: 'xyz:TSLA',
    side: 'A',
    limitPx: '354.88',
    sz: '0.0',
    oid: 12,
    timestamp: 2_000,
    triggerCondition: 'Price below 394.32',
    isTrigger: true,
    triggerPx: '394.32',
    children: [],
    isPositionTpsl: true,
    reduceOnly: true,
    orderType: 'Stop Market',
    origSz: '0.0',
    tif: null,
    cloid: null,
  };
  const entry = {
    ...stop,
    side: 'B',
    isTrigger: false,
    triggerPx: '0.0',
    triggerCondition: 'N/A',
    isPositionTpsl: false,
    reduceOnly: false,
  };
  const limit = { ...entry, oid: 10, orderType: 'Limit', limitPx: '400.5', origSz: '3.0', tif: 'Gtc', timestamp: 1_000 };
  const beside = { ...stop, oid: 11, sz: '3.0', origSz: '3.0', isPositionTpsl: false, timestamp: 1_000 };
  const { exchange, allowance, reader } = reading();
  exchange.answers = {
    frontendOpenOrders: [
      { ...stop, oid: 20, orderType: 'Trailing Stop Market', triggerCondition: 'Activation immediate, retracement 30%, best 401' },
    ],
    historicalOrders: [
      {
        order: { ...stop, triggerCondition: 'Triggered', isTrigger: false, triggerPx: '0.0', timestamp: 5_000, origSz: '3.0' },
        status: 'filled',
        statusTimestamp: 5_000,
      },
      { order: stop, status: 'triggered', statusTimestamp: 5_000 },
      { order: beside, status: 'reduceOnlyCanceled', statusTimestamp: 4_000 },
      { order: { ...limit, sz: '0.0', children: [beside] }, status: 'filled', statusTimestamp: 3_000 },
      { order: stop, status: 'open', statusTimestamp: 2_000 },
      { order: beside, status: 'open', statusTimestamp: 1_000 },
      { order: { ...limit, sz: '3.0', children: [{ ...beside, oid: 10 }] }, status: 'open', statusTimestamp: 1_000 },
    ],
  };
  const { standing, past } = await reader.orders(ADDRESS, ['', 'para'], { turn: 'replay' });
  expect(exchange.asked.map(({ body }) => body)).toEqual([
    { type: 'frontendOpenOrders', user: ADDRESS },
    { type: 'frontendOpenOrders', user: ADDRESS, dex: 'para' },
    { type: 'historicalOrders', user: ADDRESS },
  ]);
  expect(allowance.room.mock.calls.every(([, turn]) => turn === 'replay')).toBe(true);
  // A trailing stop moves its price, and nobody tells where it stood before.
  expect(standing[0]).toMatchObject({ id: '20', kind: 'unknown', endedAtMs: null });
  // Older lines than the first may be cut off anywhere among those of its moment.
  expect(past.fromMs).toBe(1_001);
  const told = past.lines.map((o) => ({ ...o, trigger: o.trigger === null ? null : formatAmount(o.trigger), sent: formatAmount(o.sent) }));
  expect(told).toHaveLength(3);
  expect(told).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: '12',
        kind: 'stop',
        trigger: '394.32',
        sent: '0',
        wholePosition: true,
        placedAtMs: 2_000,
        firedAtMs: 5_000,
        endedAtMs: 5_000,
      }),
      expect.objectContaining({ id: '11', kind: 'stop', trigger: '394.32', sent: '3', behind: '10', firedAtMs: null, endedAtMs: 4_000 }),
      expect.objectContaining({ id: '10', kind: 'limit', trigger: null, sent: '3', behind: null, placedAtMs: 1_000, endedAtMs: 3_000 }),
    ]),
  );
});
