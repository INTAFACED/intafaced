import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { freeOfSeparate, freeOfUnified, heldApart, MAIN_LIST, type Resting } from './free-margin.js';

const a = parseAmount;
const NOTHING: Resting = { futures: false, any: false, coins: false };
const FUTURES: Resting = { futures: true, any: true, coins: false };

interface Held {
  /** What the list is worth to its cross positions. */
  readonly worth?: string;
  readonly leaves?: string;
  /** Each open position: its margin, what it is worth, and whether that margin is its own. */
  readonly open?: readonly (readonly [margin: string, value: string, own?: 'isolated'])[];
}
/** One list of markets, as the exchange answers for it. */
function list({ worth = '0', leaves = '0', open = [] }: Held = {}) {
  const sum = (rows: typeof open, at: 0 | 1) => formatAmount(rows.reduce((all, row) => all + a(row[at]), 0n));
  const cross = open.filter((row) => !row[2]);
  return {
    marginSummary: { totalMarginUsed: sum(open, 0) },
    crossMarginSummary: { accountValue: worth, totalMarginUsed: sum(cross, 0), totalNtlPos: sum(cross, 1) },
    withdrawable: leaves,
    assetPositions: open.map(([marginUsed, positionValue, own]) => ({
      position: { szi: '1', marginUsed, positionValue, leverage: { type: own ?? 'cross' } },
    })),
  };
}
const balance = (total: string, hold: string) => ({ total: a(total), hold: a(hold), leaves: a(total) > a(hold) ? a(total) - a(hold) : 0n });
const shown = (value: bigint | null | undefined) =>
  value === null || value === undefined ? value : formatAmount(value).replace(/(\.\d\d)\d*$/, '$1');

async function unified(
  lists: Readonly<Record<string, Held>>,
  total: string,
  hold: string,
  resting: Readonly<Record<string, Resting>> = {},
) {
  const asked: string[] = [];
  const { [MAIN_LIST]: main = {}, ...others } = lists;
  const states = Object.entries(others).map(([dex, held]) => [dex, list(held)] as const);
  const rests = async (name: string) => {
    // As the reads do: one list is asked once, however often its answer is needed.
    if (!asked.includes(name)) asked.push(name);
    return resting[name] ?? NOTHING;
  };
  const found = await freeOfUnified({ state: list(main), others: states, one: balance(total, hold), rests });
  const on = Object.fromEntries((found.freeOn ?? []).map(({ dex, free }) => [dex, shown(free)]));
  // Not there: the same as `free`.
  const waits = found.ordersHold === undefined ? {} : { waits: formatAmount(found.ordersHold) };
  return {
    ...waits,
    cross: shown(found.free),
    isolated: 'freeIsolated' in found ? shown(found.freeIsolated) : shown(found.free),
    on,
    asked,
  };
}

// Every figure is what the exchange answered for one account in the same second, 26 December 2026, and the one it named itself for that market.
describe('one balance behind all lists: what a new order may use is the figure the exchange names for that market', () => {
  // Catches: the 1% that the exchange holds back above the margin of resting orders taken off a new order too: $795,428.38 shown for $798,587.13.
  it('orders that rest: a new one in the same list gets the hundredth back', async () => {
    const main = { worth: '431005.828642', leaves: '6980.947029', open: [['108143.781363', '324431.344089']] } as const;
    const found = await unified({ [MAIN_LIST]: main, xyz: {} }, '1222612.0785304401', '427183.692615');
    expect(found).toMatchObject({ cross: '798587.19', isolated: '798587.19', on: { xyz: '795428.38' } });
  });

  // Catches: $4,805.25 under "Set aside" where the exchange holds $14,906.07, because the list with the order named zero everywhere (2 January 2027).
  it('an order in a list that is worth nothing: the balance holds money for it all the same', async () => {
    const xyz = { worth: '10347.544667', leaves: '5542.285221', open: [['4805.259446', '71000']] } as const;
    const of = (resting: Record<string, Resting>, hold = '15007.081071', lists = {}) =>
      unified({ xyz, ...lists }, '21806.25758312', hold, resting);
    expect(await of({ [MAIN_LIST]: FUTURES })).toEqual({
      waits: '10100.81349009900990099',
      cross: '6900.18',
      isolated: '6900.18',
      on: { xyz: '6799.17' },
      asked: [MAIN_LIST],
    });
    // In another list, which is asked only once the main one explains nothing.
    const other = await of({ flx: FUTURES }, undefined, { flx: {} });
    expect(other).toMatchObject({ waits: '10100.81349009900990099', cross: '6799.17', on: { flx: '6900.18', xyz: '6799.17' } });
    // A buy of a coin lies in `hold` too, and then nothing tells the two apart.
    expect(await of({ [MAIN_LIST]: { ...FUTURES, coins: true } })).toMatchObject({ cross: null });
    expect(await of({ [MAIN_LIST]: { futures: false, any: true, coins: true } })).toMatchObject({ waits: '0', cross: '6799.17' });
    // Nothing is asked where the lists explain all of it.
    expect((await of({}, '4805.259446')).asked).toEqual([]);
  });

  // Catches: $9,030.00 offered on a stock, or with margin of its own, where the exchange takes $5,329.92.
  it('the tenth that a position keeps back: only a cross order in the main list may use it', async () => {
    const main = { worth: '1500', open: [['1233.36', '49334.4']] } as const;
    const found = await unified({ [MAIN_LIST]: main, xyz: {} }, '10263.360788', '4933.44');
    // Its orders are asked for to say that none of it is held for them. That is the same answer `heldApart` needs for the open trade.
    expect(found).toEqual({ waits: '0', cross: '9030.00', isolated: '5329.92', on: { xyz: '5329.92' }, asked: [MAIN_LIST] });
  });

  it('orders on another list give their hundredth back there and nowhere else', async () => {
    const xyz = { worth: '1500', leaves: '100', open: [['400', '4000']] } as const;
    const found = await unified({ xyz, io: {} }, '5000', '1410');
    expect(found).toEqual({ waits: '1000', cross: '3590', isolated: '3590', on: { xyz: '3600', io: '3590' }, asked: [] });
  });

  // Catches: a figure up to $425.10 off said as if it were known: the exchange named $383,875.53, and its other answers don't add up to it.
  // Catches: $458,208.01 set aside where the exchange holds $458,200.24: it reckons orders for 39.9 million PUMP at 0.00151, not at 0.00151096.
  it('what waiting orders hold is the sum of the exchange, also where one list lets nothing go', async () => {
    const open = [
      ['16453.971164', '329079.42328'],
      ['125409.47845', '1254094.7845'],
      ['69177.586221', '412115.15', 'isolated'],
    ] as const;
    const lists = {
      [MAIN_LIST]: { worth: '338802.091601', open },
      xyz: { worth: '42193.181242', leaves: '417.754269', open: [['0.01181', '0.095098', 'isolated']] },
      io: { worth: '25923.30741', leaves: '256.66641' },
    } as const;
    const read = async (main: Resting) => (await unified(lists, '918016.99984639', '477923.759138', { [MAIN_LIST]: main })).waits;
    expect(await read(FUTURES)).toMatch(/^247949\.24/);
    // buys of coins lie in the same figure
    expect(await read({ ...FUTURES, coins: true })).toBeUndefined();
    expect(await read(NOTHING)).toBe('67442.067973');
    // all of it is held, and then the exchange doesn't say how much more they need
    expect((await unified({ xyz: lists.xyz }, '42193.193052', '42193.193052')).waits).toBeUndefined();
  });

  it('orders that take all of a list: not known, in that list only', async () => {
    const main = {
      worth: '1479210.550002',
      open: [
        ['524433.333333', '6293200'],
        ['718792.823627', '19072931.03', 'isolated'],
      ],
    } as const;
    const read = (resting: Resting) =>
      unified({ [MAIN_LIST]: main, xyz: {} }, '2519601.690332', '2249537.823627', { [MAIN_LIST]: resting });
    expect(await read(FUTURES)).toEqual({ waits: '892500', cross: null, isolated: null, on: { xyz: '270063.86' }, asked: [MAIN_LIST] });
    // What is held back beside the positions is then for something else: a coin somebody buys.
    expect(await read({ futures: false, any: true, coins: true })).toMatchObject({ cross: '374950.53', isolated: '270063.86' });
  });

  it('nothing may leave: a cross order still has the balance less the margin in use, any other one nothing', async () => {
    const main = { worth: '100000', open: [['60000', '1600000']] } as const;
    const read = (resting: Resting) => unified({ [MAIN_LIST]: main, xyz: {} }, '153292.89', '153292.89', { [MAIN_LIST]: resting });
    expect(await read(NOTHING)).toMatchObject({ cross: '93292.89', isolated: '0', on: { xyz: '0' } });
    expect(await read(FUTURES)).toMatchObject({ cross: null, on: { xyz: '0' } });
  });
});

describe('money of its own in each list', () => {
  const read = async (held: Held, resting = NOTHING) => {
    const { free, ...more } = await freeOfSeparate(list(held), async () => resting);
    return { cross: shown(free), isolated: 'freeIsolated' in more ? shown(more.freeIsolated) : shown(free) };
  };
  // Catches: the tenth of a cross position offered to an order with margin of its own.
  it('with margin of its own an order may use only what may leave', async () => {
    expect(await read({ worth: '1000', leaves: '600', open: [['100', '4000']] })).toEqual({ cross: '900', isolated: '600' });
    expect(await read({ worth: '300', leaves: '0', open: [['100', '4000']] }, FUTURES)).toEqual({ cross: null, isolated: '0' });
    expect(await read({ worth: '500', leaves: '400', open: [['100', '500']] })).toEqual({ cross: '400', isolated: '400' });
  });
});

// Every figure is what the exchange answered for one account in the same second, 27 December 2026. It names a size in whole steps, so its own
// figure lies less than one step under ours.
describe('own orders that rest against an open position: a new order in that market', () => {
  type Row = readonly [
    side: 'A' | 'B',
    limitPx: string,
    sz: string,
    more?: { readonly reduceOnly?: true; readonly isTrigger?: true; readonly origSz?: string },
  ];
  type Open = readonly [szi: string, positionValue: string, marginUsed: string, type: 'cross' | 'isolated', value: number];
  const COIN = 'COIN';
  /** `worth` is what the list is worth to its cross positions, `leaves` what may leave it. */
  const state = ([szi, positionValue, marginUsed, type, value]: Open, worth = '0', leaves = '0') => {
    const cross =
      type === 'cross' ? { totalMarginUsed: marginUsed, totalNtlPos: positionValue } : { totalMarginUsed: '0', totalNtlPos: '0' };
    return {
      marginSummary: { totalMarginUsed: marginUsed },
      crossMarginSummary: { accountValue: worth, ...cross },
      withdrawable: leaves,
      assetPositions: [{ position: { coin: COIN, szi, positionValue, marginUsed, leverage: { type, value } } }],
    };
  };
  const rows = (orders: readonly Row[], coin = COIN) => orders.map(([side, limitPx, sz, more]) => ({ coin, side, limitPx, sz, ...more }));
  /** Orders in another market of the same list. */
  const elsewhere = rows([['B', '1', '1']], 'OTHER');
  const left = (free: string, [found]: ReturnType<typeof heldApart>) => shown(a(free) - (found?.[1] ?? 0n));
  const apart = (...asked: Parameters<typeof heldApart> extends [string, ...infer Rest] ? Rest : never) => heldApart('xyz', ...asked);

  // Catches: $86,761.76 shown where the exchange takes $86,757.43 in steps of $0.79.
  it('sells above a long with margin of its own', () => {
    const orders = rows([
      ['A', '1593.9', '0.191'],
      ['A', '1594.6', '19.137'],
      ['B', '1593.6', '0.191'],
    ]);
    const long: Open = ['5.932', '9455.608', '4727.231597', 'isolated', 2];
    expect(left('86761.763372', apart(state(long), [...orders, ...elsewhere]))).toBe('86757.67');
  });

  // Catches: $209,845.84 shown for $209,918.90. Much of this position's margin is more than it needs, and a sell sets it free.
  it('a position with more margin of its own than it needs: a new order may use more', () => {
    const orders = rows([
      ['A', '13.134', '31.12'],
      ['A', '13.194', '124.46'],
      ['A', '13.345', '311.15'],
      ['A', '13.572', '466.73'],
      ['A', '13.874', '622.3'],
      ['B', '13.039', '30.15'],
    ]);
    const long: Open = ['38.3', '500.9257', '127.217332', 'isolated', 10];
    expect(left('209845.843889', apart(state(long), [...orders, ...elsewhere]))).toBe('209918.91');
  });

  // Catches: $178,270.77 shown for $178,204.66, four cents of which are a price that moved between the two answers.
  it('sells above a long that shares its margin', () => {
    const orders = rows([
      ['A', '0.029824', '337000'],
      ['A', '0.030061', '1010000'],
    ]);
    const long: Open = ['531654', '15785.338914', '3157.067782', 'cross', 5];
    expect(left('178270.774073', apart(state(long), [...orders, ...elsewhere]))).toBe('178204.69');
  });

  // Catches: $156,116.15 shown for $156,132.04, and a figure up to $46 off said as if it were known.
  it('buys under a short: known only where no other market of the list has orders', () => {
    const orders = rows([
      ['B', '148.42', '50'],
      ['B', '131', '3'],
      ['B', '120', '8.33'],
      ['B', '106', '94.33'],
    ]);
    const short = state(['-6.26', '983.8842', '115.591074', 'isolated', 10], '1700.036161', '16.832041');
    expect(left('156116.153072', apart(short, orders))).toBe('156132.07');
    expect(apart(short, [...orders, ...elsewhere])).toEqual([[COIN, null]]);
    // Nor where nothing may leave: then nobody can tell how much is held for them.
    expect(apart({ ...short, withdrawable: '0' }, orders)).toEqual([[COIN, null]]);
    // An order for a coin holds nothing of what futures hold.
    expect(left('156116.153072', apart(short, [...orders, ...rows([['B', '1', '1']], '@107')]))).toBe('156132.07');
  });

  // Catches: $86,306.77 shown for a new sell where the exchange takes $62,976.34, and $63.50 for $46.78 (1 January 2027). A buy may use all of it.
  it('exits far above a long leave a new sell less, and a buy as much as before', () => {
    const only = { reduceOnly: true } as const;
    const long: Open = ['292828', '33004.351052', '11001.45035', 'cross', 3];
    const far = apart(state(long), rows([['A', '0.68', '200000', only]]));
    expect([far[0]![2], left('86306.7673', far)]).toEqual(['sell', '62976.33']);
    const small: Open = ['5000', '33.195', '6.639', 'cross', 5];
    expect(left('63.498632', apart(state(small), rows([['A', '0.03', '5000', only]])))).toBe('46.77');
    // It counts with all it was sent with. Beside other orders against the position no account told, so it isn't known.
    expect(left('63.498632', apart(state(small), rows([['A', '0.03', '4000', { ...only, origSz: '5000' }]])))).toBe('46.77');
    const mixed = rows([
      ['A', '0.03', '5000', only],
      ['A', '0.01', '100'],
    ]);
    expect(apart(state(small), mixed)).toContainEqual([COIN, null, 'sell']);
    // A short has them far below, where they are worth less than it is.
    expect(apart(state(['-5000', '33.195', '6.639', 'cross', 5]), rows([['B', '0.001', '5000', only]]))).toEqual([]);
  });

  // Catches: $57,555.94 shown for a new buy where the exchange takes $56,168.22, with 919 of 4,000 left to close.
  it('an exit that was sent for more than twice what is open holds margin itself', () => {
    const only = { reduceOnly: true } as const;
    const short = state(['-919.03', '131219.1034', '13121.91034', 'cross', 10], '40158.03883', '267.68444');
    const orders = rows([['B', '136', '919.03', { ...only, origSz: '4000' }]]);
    const found = apart(short, orders);
    expect([found[0]![2], left('57555.942254', found)]).toEqual(['buy', '56168.20']);
    // A new sell may use all that it holds.
    expect(found.slice(1).map(([, more, side]) => [shown(more!), side])).toEqual([['-26768.44', 'sell']]);
    // Under a short only what the list holds tells how much, and another market's order can be a part of that.
    expect(apart(short, [...orders, ...elsewhere])).toEqual([[COIN, null, 'buy']]);
  });

  // Catches: $650,482.17 shown for a new buy where the exchange takes $673,852.53, because its exits hold more than the buy that waits (2 January 2027).
  it('a new order beside the position may use what the exits hold above the orders there', () => {
    const only = { reduceOnly: true } as const;
    const long = state(['13592.13', '51563.104368', '21978.779705', 'isolated', 3]);
    const orders = rows([
      ['B', '3.61', '13850.42'],
      ['A', '3.92', '8512.41', { ...only, origSz: '26668.58' }],
      ['A', '4.3393', '5079.72', { ...only, origSz: '29525.92' }],
    ]);
    const found = apart(long, [...orders, ...elsewhere]);
    expect(found.map(([, , side]) => side)).toEqual(['sell', 'buy']);
    // Nine cents apart from the exchange, which cuts the average price of those exits to the market's last digit: it takes 652,131.46 and 673,852.53.
    expect(left('650482.166024', found)).toBe('652131.55');
    expect(left('650482.166024', found.slice(1))).toBe('673852.62');
  });

  it('nothing is apart without such orders, or where the ones beside the position hold more', () => {
    const long = state(['1', '100', '10', 'cross', 10], '1000', '900');
    expect(apart(long, rows([['B', '90', '4']]))).toEqual([]);
    const held = [
      ['A', '110', '1', { reduceOnly: true }],
      ['A', '110', '9', { isTrigger: true }],
    ] as const;
    expect(apart(long, rows(held))).toEqual([]);
    const both = [
      ['A', '110', '3'],
      ['B', '90', '4'],
    ] as const;
    expect(apart(long, rows(both))).toEqual([]);
    expect(apart(state(['0', '0', '0', 'cross', 10]), rows([['A', '110', '3']]))).toEqual([]);
  });

  // Catches: a figure that counts only what is left of an order, where the exchange holds the margin of all it was sent with until it is filled whole.
  it('orders that are filled in part: beside the position all they were sent with, against it only where that changes nothing', () => {
    const long = state(['1', '100', '10', 'cross', 10], '1000', '900');
    const here = (...orders: Row[]) => apart(long, [...rows(orders), ...elsewhere]).map(([, more]) => more && shown(more));
    const sell: Row = ['A', '110', '4'];
    // 440 at 10x are 44. For a new order the position takes 20 off that, and in the figures of the exchange 22.
    expect(here(sell)).toEqual(['2']);
    // A purchase of 5 at 90 holds 45, also while 1 of it is left. One of 1 holds 9.
    expect(here(sell, ['B', '90', '1', { origSz: '5' }])).toEqual([]);
    expect(here(sell, ['B', '90', '1', { origSz: '1' }])).toEqual(['2']);
    expect(here(['A', '110', '4', { origSz: '5' }])).toEqual(['2']);
    expect(here(['A', '110', '1.9', { origSz: '4' }])).toEqual([null]);
    expect(here(['A', '110', '0.5', { origSz: '1' }])).toEqual([]);
  });

  it('orders that could not be read: not known in the market of an open position', () => {
    expect(apart(state(['1', '100', '10', 'cross', 10]), null)).toEqual([[COIN, null]]);
  });
});
