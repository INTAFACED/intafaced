/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { d, text } from '../src/decimal.js';
import { byHand, cancelOrder, moveMarks, placeOrders, setLeverage, type Wire } from '../src/engine.js';
import { info, rowsWeight, weightOf } from '../src/info.js';
import { LEDGER_KINDS, ledgerRow } from '../src/ledger.js';
import { asOf, newest } from '../src/view.js';
import { MARKETS, World } from '../src/world.js';

const USER = `0x${'a'.repeat(40)}`;
const AGENT = `0x${'d'.repeat(40)}`;
const START = Date.UTC(2026, 11, 1);
const HOUR = 3_600_000;
type Dict = Record<string, any>;

const world0 = (): World => {
  const world = new World({ startAt: START });
  world.deposit(USER, '100000');
  world.advance(1_000);
  return world;
};
const ask = (world: World, type: string, more: Dict = {}, view = newest(world)): any => info(world, view, { type, user: USER, ...more });
const wire = (more: Partial<Wire> & Pick<Wire, 'a'>): Wire => ({
  b: true,
  p: '51000',
  s: '0.1',
  r: false,
  t: { limit: { tif: 'Ioc' } },
  ...more,
});
const stop = (trigger: string, tpsl = 'sl', s = '0.1'): Wire =>
  wire({ a: 0, b: false, p: '40000', s, r: true, t: { trigger: { isMarket: true, triggerPx: trigger, tpsl } } });
const cloid = (n: number): string => `0x${n.toString(16).padStart(32, '0')}`;
const place = (world: World, ...wires: Wire[]) =>
  placeOrders(world, { account: world.account(USER), wires, grouping: 'na', builder: null });

// ---- the form of an answer ----

const real = (name: string): unknown => JSON.parse(readFileSync(new URL(`./real/${name}.json`, import.meta.url), 'utf8'));
const kind = (v: unknown): string => {
  if (v === null || Array.isArray(v)) return v === null ? 'null' : 'list';
  if (typeof v !== 'string') return typeof v;
  if (/^-?\d+(\.\d+)?$/.test(v)) return 'decimal';
  const hex = /^0x([0-9a-f]*)$/i.exec(v);
  return hex ? `0x with ${hex[1]?.length} digits` : v === '' ? 'empty' : 'text';
};
/** The same fields; and rows that name their type are only compared with rows of that type. */
const keysOf = (v: Dict): string => `${typeof v.type === 'string' ? `${v.type}: ` : ''}${Object.keys(v).sort().join()}`;
/** Every way in which an answer is unlike all the real ones. */
function unlike(ours: unknown, samples: readonly unknown[], path = ''): string[] {
  const same = samples.filter((s) => kind(s) === kind(ours));
  if (same.length === 0) return [`${path} is ${kind(ours)}, real: ${[...new Set(samples.map(kind))].join(' or ')}`];
  if (Array.isArray(ours)) {
    const inside = (same as unknown[][]).flat();
    if (ours.length === 0 && (same as unknown[][]).every((s) => s.length > 0)) return [`${path} is empty`];
    return ours.flatMap((x, i) => unlike(x, inside, `${path}[${i}]`));
  }
  if (kind(ours) !== 'object') return [];
  const alike = (same as Dict[]).filter((s) => keysOf(s) === keysOf(ours as Dict));
  if (alike.length === 0) return [`${path} has ${keysOf(ours as Dict)}, real: ${[...new Set((same as Dict[]).map(keysOf))].join(' or ')}`];
  const fields = Object.entries(ours as Dict);
  return fields.flatMap(([key, value]) =>
    unlike(
      value,
      alike.map((s) => s[key]),
      `${path}.${key}`,
    ),
  );
}

/** An account to which about everything happened. */
function busy(): World {
  const world = world0();
  const account = world.account(USER);
  setLeverage(world, { account, coin: 'ETH', value: 5, isCross: false });
  place(
    world,
    wire({ a: 0, c: cloid(1) }),
    wire({ a: 1, p: '2100', s: '1', c: cloid(2) }),
    wire({ a: 2, b: false, p: '99', s: '20', c: cloid(3) }),
  );
  place(world, wire({ a: 0, p: '49000', t: { limit: { tif: 'Gtc' } }, c: cloid(4) }), stop('45000'), stop('48000'));
  place(world, wire({ a: 0, b: false, p: '52000', r: true, t: { limit: { tif: 'Gtc' } } }));
  world.advance(1_000);
  world.payFunding('BTC', '0.0000125');
  moveMarks(world, { BTC: '47900' });
  place(world, wire({ a: 0, s: '0.2', c: cloid(5) }));
  world.next = { ...world.next, fills: d('0.1') };
  place(world, wire({ a: 0, s: '0.3', c: cloid(6) }));
  world.advance(1_000);
  for (const kind of LEDGER_KINDS)
    if (LEDGER_KINDS.indexOf(kind) < 19)
      world.step(() => world.addLedger(account, ledgerRow(kind, { user: USER, usdc: kind === 'spotGenesis' ? '-5' : '5' })));
  world.step(() => account.agents.set(world.change, [{ name: 'made-up', address: AGENT, until: START + 1_000 * HOUR }]));
  return world;
}

describe('the form of an answer', () => {
  const world = busy();
  const nobody = { user: `0x${'e'.repeat(40)}` };
  const one = { user: USER, coin: 'BTC', builder: AGENT, startTime: 0 };
  const cases: [type: string, more?: Dict, samples?: readonly string[]][] = [
    ['meta'],
    ['metaAndAssetCtxs'],
    ['l2Book'],
    ['exchangeStatus'],
    ['perpDexs'],
    ['fundingHistory'],
    ['clearinghouseState', {}, ['clearinghouseState', 'clearinghouseState.isolated']],
    ['clearinghouseState', nobody, ['clearinghouseState.nobody']],
    ['spotClearinghouseState'],
    ['activeAssetData'],
    ['openOrders'],
    ['frontendOpenOrders'],
    ['orderStatus', { oid: cloid(6) }],
    ['orderStatus', { oid: 7 }, ['orderStatus.unknown']],
    ['historicalOrders'],
    ['userFills'],
    ['userFillsByTime'],
    ['userFunding'],
    ['userNonFundingLedgerUpdates'],
    ['extraAgents'],
    ['userAbstraction'],
    ['userRole'],
    ['userRole', nobody, ['userRole.nobody']],
    ['maxBuilderFee'],
    ['referral'],
    ['userFees'],
    ['userRateLimit'],
    ['portfolio'],
  ];
  it.each(cases)('%s %j is written like the real one', (type, more = {}, samples = [type]) => {
    expect(unlike(info(world, newest(world), { type, ...one, ...more }), withoutCloid(type, samples.map(real)))).toEqual([]);
  });
  it('a field too many, one missing and another kind of value are all seen', () => {
    const sample = [{ px: '1.0', n: 1 }];
    expect(
      [{ px: '1.0' }, { px: '1.0', n: 1, more: 1 }, { px: 'x', n: 1 }, { px: '1.0', n: '1' }].map((row) => unlike([row], [sample]).length),
    ).toEqual([1, 1, 1, 1]);
    expect(unlike([{ px: '2.5', n: 7 }], [sample])).toEqual([]);
  });
  it('allMids: a price for every market, and never the mark', () => {
    const mids = ask(world, 'allMids');
    expect(unlike(Object.values(mids), [Object.values(real('allMids') as Dict)])).toEqual([]);
    for (const { name } of MARKETS) expect(d(mids[name])).not.toBe(world.mark(name));
    const [bid, offer] = ask(world, 'l2Book', { coin: 'BTC' }).levels.map((side: Dict[]) => d(side[0]?.px));
    expect(d(mids.BTC) > bid && d(mids.BTC) < offer).toBe(true);
  });
});
/** The recorded fills all had a client id; the library's types and the documentation say it is left out otherwise. */
function withoutCloid(type: string, samples: readonly unknown[]): readonly unknown[] {
  if (type !== 'userFills' && type !== 'userFillsByTime') return samples;
  return [...samples, ...samples.map((rows) => (rows as Dict[]).map(({ cloid: _cloid, ...row }) => row))];
}

// ---- the numbers ----

/** Puts a real account into a world: its positions at its marks, and as much money as it had. */
function rebuilt(state: Dict, coins: readonly string[]): { world: World; user: string } {
  const all = (state.assetPositions as Dict[]).map((a) => a.position).filter((p) => coins.includes(p.coin));
  const markOf = (p: Dict): string => (Math.abs(Number(p.positionValue)) / Math.abs(Number(p.szi))).toFixed(6);
  const world = new World({ startAt: START, marks: Object.fromEntries(all.map((p) => [p.coin, markOf(p)])) });
  world.step(() => {
    const account = world.account(USER);
    for (const p of all) {
      const position = { size: d(p.szi), entry: d(p.entryPx), leverage: p.leverage.value, isolated: null };
      // The entry price is given rounded, so the gain comes out a little different; the margin must not.
      const isolated = p.leverage.type === 'isolated' ? d(p.marginUsed) - world.upnl(p.coin, position) : null;
      world.setPosition(account, p.coin, { ...position, isolated });
    }
    const gains = d(state.marginSummary.accountValue) - world.value(account);
    account.cash.set(world.change, gains);
  });
  return { world, user: USER };
}

describe('the numbers of an account', () => {
  it('come out as the real ones for a real account with three shared positions', () => {
    const state = real('clearinghouseState') as Dict;
    const ours = ask(rebuilt(state, ['BTC', 'ETH', 'SOL']).world, 'clearinghouseState');
    const near = (a: string, b: string, by: number) => expect(Math.abs(Number(a) - Number(b))).toBeLessThan(by);
    for (const key of ['accountValue', 'totalNtlPos', 'totalRawUsd', 'totalMarginUsed'])
      near(ours.marginSummary[key], state.marginSummary[key], 5e-6);
    near(ours.crossMaintenanceMarginUsed, state.crossMaintenanceMarginUsed, 5e-6);
    for (const [i, { position: p }] of (state.assetPositions as Dict[]).entries()) {
      const { position: o } = ours.assetPositions[i];
      expect([o.coin, o.szi, o.entryPx, o.maxLeverage, o.leverage]).toEqual([p.coin, p.szi, p.entryPx, p.maxLeverage, p.leverage]);
      near(o.marginUsed, p.marginUsed, 5e-6);
      near(o.returnOnEquity, p.returnOnEquity, 1e-4);
      if (p.liquidationPx === null) expect(o.liquidationPx).toBeNull();
      else expect(Number(o.liquidationPx) / Number(p.liquidationPx)).toBeCloseTo(1, 7);
    }
  });
  it('come out as the real ones for isolated positions', () => {
    const state = real('clearinghouseState.isolated') as Dict;
    const ours = ask(rebuilt(state, ['BTC', 'ETH']).world, 'clearinghouseState');
    for (const { position: o } of ours.assetPositions as Dict[]) {
      const p = (state.assetPositions as Dict[]).map((a) => a.position).find((x) => x.coin === o.coin);
      expect(Number(o.liquidationPx) / Number(p.liquidationPx)).toBeCloseTo(1, 6);
      expect(Number(o.leverage.rawUsd)).toBeCloseTo(Number(p.leverage.rawUsd), 5);
    }
  });
  it('what can be taken out leaves a tenth of the positions, and what resting orders need', () => {
    const world = world0();
    place(world, wire({ a: 0, s: '1' }));
    const { marginSummary, withdrawable } = ask(world, 'clearinghouseState');
    expect(marginSummary.totalNtlPos).toBe('50000.0');
    expect(d(marginSummary.accountValue) - d(withdrawable)).toBe(d('5000'));
    place(world, wire({ a: 0, p: '40000', s: '1', t: { limit: { tif: 'Gtc' } } }));
    expect(d(withdrawable) - d(ask(world, 'clearinghouseState').withdrawable)).toBe(d('1000'));
  });
  it('funding is counted from the opening and from the last change', () => {
    const world = world0();
    const pay = () => (world.advance(HOUR), world.payFunding('BTC', '0.0001'));
    place(world, wire({ a: 0, s: '1' }));
    pay();
    place(world, wire({ a: 0, s: '1' }));
    pay();
    expect(ask(world, 'clearinghouseState').assetPositions[0].position.cumFunding).toEqual({
      allTime: '15.0',
      sinceOpen: '15.0',
      sinceChange: '10.0',
    });
    byHand(world, { address: USER, coin: 'BTC', size: '-3' });
    pay();
    expect(ask(world, 'clearinghouseState').assetPositions[0].position.cumFunding).toEqual({
      allTime: '10.0',
      sinceOpen: '-5.0',
      sinceChange: '-5.0',
    });
  });
});

// ---- orders ----

describe('orders', () => {
  const history = (world: World) => ask(world, 'historicalOrders').map((r: Dict) => [r.status, r.order.sz, r.order.triggerCondition]);
  it('one that rested has a row for each state, the newest first', () => {
    const world = world0();
    place(world, wire({ a: 0, p: '49000', t: { limit: { tif: 'Gtc' } }, c: cloid(1) }));
    world.advance(1);
    cancelOrder(world, world.account(USER), (o) => o.cloid === cloid(1));
    expect(history(world)).toEqual([
      ['canceled', '0.1', 'N/A'],
      ['open', '0.1', 'N/A'],
    ]);
  });
  it('one that was filled only partly and at once is called filled, with what is left', () => {
    const world = world0();
    world.next = { ...world.next, fills: d('0.03') };
    place(world, wire({ a: 0, c: cloid(1) }));
    expect(history(world)).toEqual([
      ['filled', '0.07', 'N/A'],
      ['open', '0.1', 'N/A'],
    ]);
    expect(ask(world, 'orderStatus', { oid: cloid(1) }).order).toMatchObject({ status: 'filled', order: { sz: '0.07', origSz: '0.1' } });
  });
  it('a refused one has one row, a stop that went off three, a liquidation is a market order', () => {
    const world = world0();
    place(world, wire({ a: 0, p: '40000' }));
    expect(history(world)).toEqual([['iocCancelRejected', '0.1', 'N/A']]);
    place(world, wire({ a: 0 }));
    place(world, stop('49000'));
    world.advance(1);
    moveMarks(world, { BTC: '48999' });
    expect(history(world).slice(0, 3)).toEqual([
      ['filled', '0.0', 'Triggered'],
      ['triggered', '0.1', 'Price below 49000'],
      ['open', '0.1', 'Price below 49000'],
    ]);
  });
  it('are unknown for as long as the venue is late with them', () => {
    const world = world0();
    world.late.ordersMs = 500;
    place(world, wire({ a: 0, c: cloid(1) }));
    expect(ask(world, 'orderStatus', { oid: cloid(1) })).toEqual({ status: 'unknownOid' });
    expect(history(world)).toEqual([]);
    world.advance(500);
    expect(ask(world, 'orderStatus', { oid: cloid(1) }).status).toBe('order');
  });
});

// ---- lists, servers, limits ----

describe('lists', () => {
  const many = (rows: number): World => {
    const world = new World({ startAt: START });
    const account = world.account(USER);
    for (let i = 0; i < rows; i += 1) {
      world.advance(1);
      world.step(() => {
        world.addFill(account, { ...fill, tid: i, time: world.now() });
        world.addLedger(account, ledgerRow('deposit', { user: USER, usdc: '1' }));
        account.funding.push({
          change: world.change,
          time: world.now(),
          shownAt: world.now(),
          row: { time: world.now(), hash: '0x', delta: { usdc: '0', coin: 'BTC' } },
        });
      });
    }
    return world;
  };
  const fill = {
    coin: 'BTC',
    px: '1.0',
    sz: '1.0',
    side: 'B',
    closedPnl: '0.0',
    fee: '0.0',
    crossed: true,
    dir: 'Open Long',
    startPosition: '0.0',
  };
  const world = many(10_010);
  it('stop where the real ones stop', () => {
    const times = (type: string, more: Dict = {}) => {
      const rows = ask(world, type, { startTime: 0, ...more }) as Dict[];
      return [rows.length, rows[0]?.time - START, rows.at(-1)?.time - START];
    };
    expect(times('userFills')).toEqual([2_000, 10_010, 8_011]);
    // Only the newest 10,000 can be had at all.
    expect(times('userFillsByTime')).toEqual([2_000, 11, 2_010]);
    expect(times('userFillsByTime', { startTime: START + 100, endTime: START + 102 })).toEqual([3, 100, 102]);
    expect(times('userNonFundingLedgerUpdates')).toEqual([2_000, 1, 2_000]);
    expect(times('userFunding')).toEqual([500, 1, 500]);
  });
  it('and every answer is as old as the server that gives it', () => {
    const old = asOf(world, START + 50);
    expect(ask(world, 'userFills', {}, old)).toHaveLength(50);
    expect(ask(world, 'exchangeStatus', {}, old).time).toBe(START + 50);
    const other = world0();
    place(other, wire({ a: 0, c: cloid(1) }));
    const before = asOf(other, START + 500);
    expect(ask(other, 'clearinghouseState', {}, before)).toMatchObject({
      assetPositions: [],
      time: START + 500,
      marginSummary: { accountValue: '100000.0' },
    });
    expect(ask(other, 'orderStatus', { oid: cloid(1) }, before)).toEqual({ status: 'unknownOid' });
    expect(ask(other, 'clearinghouseState', {}, asOf(other, START - 1)).marginSummary.accountValue).toBe('0.0');
  });
  it('a row can show later than it happened', () => {
    const late = world0();
    late.late.fillsMs = 700;
    place(late, wire({ a: 0 }));
    expect(ask(late, 'userFills')).toEqual([]);
    expect(ask(late, 'clearinghouseState').assetPositions).toHaveLength(1);
    late.advance(700);
    expect(ask(late, 'userFills')).toHaveLength(1);
  });
});

describe('questions', () => {
  it('that cannot be read are told apart from ones about nothing', () => {
    const world = world0();
    const view = newest(world);
    for (const body of [
      {},
      { type: 'nonsense' },
      { type: 'toString' },
      { type: 'clearinghouseState' },
      { type: 'userFills', user: '0x1' },
    ]) {
      expect(info(world, view, body)).toBeUndefined();
    }
    expect(ask(world, 'userFillsByTime')).toBeUndefined();
    expect(ask(world, 'l2Book', { coin: 'NOSUCH' })).toBeNull();
    expect(ask(world, 'clearinghouseState', { dex: 'nosuch' })).toBeNull();
    // An API wallet that ran out is nobody.
    const owner = world.account(USER);
    world.step(() => owner.agents.set(world.change, [{ name: 'x', address: AGENT, until: world.now() + 10 }]));
    expect(ask(world, 'userRole', { user: AGENT })).toEqual({ role: 'agent', data: { user: USER } });
    world.advance(10);
    expect(ask(world, 'userRole', { user: AGENT })).toEqual({ role: 'missing' });
  });
  it('weigh what the rate limit page says', () => {
    expect(['l2Book', 'clearinghouseState', 'meta', 'extraAgents', 'userRole'].map(weightOf)).toEqual([2, 2, 20, 20, 60]);
    const rows = Array.from({ length: 119 }, () => null);
    expect(['userFills', 'userNonFundingLedgerUpdates', 'candleSnapshot', 'frontendOpenOrders'].map((t) => rowsWeight(t, rows))).toEqual([
      5, 5, 1, 0,
    ]);
    expect(rowsWeight('userFills', null)).toBe(0);
  });
});

describe('the profit in the value history', () => {
  it('is the value without what was paid in', () => {
    const world = world0();
    place(world, wire({ a: 0, s: '1' }));
    world.advance(HOUR);
    moveMarks(world, { BTC: '51000' });
    world.payFunding('BTC', '0.0001');
    world.deposit(USER, '5000');
    const [, all] = ask(world, 'portfolio')[3];
    const [[, value], [, profit]] = [all.accountValueHistory.at(-1), all.pnlHistory.at(-1)];
    expect(text(d(value) - d(profit))).toBe(world.truth(USER).net);
  });
});
