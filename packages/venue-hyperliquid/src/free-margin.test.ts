import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { freeOfSeparate, freeOfUnified, MAIN_LIST, type Resting } from './free-margin.js';

const a = parseAmount;
const NOTHING: Resting = { futures: false, any: false };
const FUTURES: Resting = { futures: true, any: true };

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
    asked.push(name);
    return resting[name] ?? NOTHING;
  };
  const found = await freeOfUnified({ state: list(main), others: states, one: balance(total, hold), rests });
  const on = Object.fromEntries((found.freeOn ?? []).map(({ dex, free }) => [dex, shown(free)]));
  // Not there: the same as `free`.
  return { cross: shown(found.free), isolated: 'freeIsolated' in found ? shown(found.freeIsolated) : shown(found.free), on, asked };
}

// Every figure is what the exchange answered for one account in the same second, 26 December 2026, and the one it named itself for that market.
describe('one balance behind all lists: what a new order may use is the figure the exchange names for that market', () => {
  // Catches: the 1% that the exchange holds back above the margin of resting orders taken off a new order too: $795,428.38 shown for $798,587.13.
  it('orders that rest: a new one in the same list gets the hundredth back', async () => {
    const main = { worth: '431005.828642', leaves: '6980.947029', open: [['108143.781363', '324431.344089']] } as const;
    const found = await unified({ [MAIN_LIST]: main, xyz: {} }, '1222612.0785304401', '427183.692615');
    expect(found).toMatchObject({ cross: '798587.19', isolated: '798587.19', on: { xyz: '795428.38' } });
  });

  // Catches: $9,030.00 offered on a stock, or with margin of its own, where the exchange takes $5,329.92.
  it('the tenth that a position keeps back: only a cross order in the main list may use it', async () => {
    const main = { worth: '1500', open: [['1233.36', '49334.4']] } as const;
    const found = await unified({ [MAIN_LIST]: main, xyz: {} }, '10263.360788', '4933.44');
    expect(found).toEqual({ cross: '9030.00', isolated: '5329.92', on: { xyz: '5329.92' }, asked: [] });
  });

  it('orders on another list give their hundredth back there and nowhere else', async () => {
    const xyz = { worth: '1500', leaves: '100', open: [['400', '4000']] } as const;
    const found = await unified({ xyz, io: {} }, '5000', '1410');
    expect(found).toEqual({ cross: '3590', isolated: '3590', on: { xyz: '3600', io: '3590' }, asked: [] });
  });

  // Catches: a figure up to $425.10 off said as if it were known: the exchange named $383,875.53, and its other answers don't add up to it.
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
    expect(await read(FUTURES)).toEqual({ cross: null, isolated: null, on: { xyz: '270063.86' }, asked: [MAIN_LIST] });
    // What is held back beside the positions is then for something else: a coin somebody buys.
    expect(await read({ futures: false, any: true })).toMatchObject({ cross: '374950.53', isolated: '270063.86' });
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
