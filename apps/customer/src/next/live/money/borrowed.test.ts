/** Dollars borrowed on coins somebody keeps: they can be spent, and no sum of the app takes them for money of theirs. */
import { describe, expect, it } from 'vitest';
import { dec, str, sub, sumOf, ZERO } from '../../../data/decimal';
import { liesThere } from '../../base/total';
import { written } from './cents';
import { haveOf, type Seen, type Trading } from './have';
import { ago, d, iso, none, past } from './month.testkit';
import { movedOf, type Apart } from './moved';
import { changeOf, driftOf, madeOf } from './past';

const NOW = Date.parse('2026-12-24T01:00:00Z');
const PRICES: Record<string, string> = { USDC: '1', BTC: '90000', HYPE: '40' };
const seen = (trading: Partial<Trading>): Seen => ({
  address: '0xme',
  exchange: 'Practice',
  trading: {
    value: { coins: [], leaves: '0', stays: false, apart: [], positions: [], orders: [], ...trading },
    at: NOW,
  },
  wallet: [],
  spending: null,
  between: { value: [], at: NOW },
  price: (asset) => PRICES[asset] ?? null,
  change: () => null,
  name: () => null,
});
const coins = (dollars: string) => [
  { asset: 'USDC', amount: dollars, sure: true },
  { asset: 'BTC', amount: '0.1', sure: true },
];
const trades = (have: ReturnType<typeof haveOf>) => have.places.find(({ where }) => where === 'trading')!;
const totalOf = (amounts: readonly (string | null)[]) => str(sumOf(amounts.map((one) => dec(one) ?? ZERO)));

describe('what somebody has', () => {
  // Catches: a loan that looks like a gift, dollars that can leave but aren't said to, and a place whose parts don't make its sum.
  it('is the same before and after a loan, while what may leave grows by it', () => {
    const before = haveOf(seen({ coins: coins('100'), leaves: '100' }), NOW),
      after = haveOf(seen({ coins: coins('300'), leaves: '300', owed: '200' }), NOW),
      spent = haveOf(seen({ coins: coins('50'), leaves: '50', owed: '200' }), NOW);
    expect(before.everything).toBe('9100');
    expect(after.everything).toBe('9100');
    expect(spent.everything).toBe('8850');
    expect([before, after, spent].map((one) => trades(one).mayLeave)).toEqual(['100', '300', '50']);
    for (const have of [before, after, spent]) {
      expect(have.everything).toBe(totalOf(have.holdings.map(({ value }) => value)));
      const { value, mayLeave, stuck } = trades(have);
      expect(value).toBe(totalOf([mayLeave, ...stuck.map(({ amount }) => amount)]));
      for (const one of stuck) if (one.parts) expect(one.amount).toBe(totalOf(one.parts.map(({ amount }) => amount)));
    }
    // The coin keeps its own worth beside it: on the page it stood there at what it is worth less the loan.
    const shown = written(after),
      place = trades({ ...after, ...shown });
    expect(place.stuck.map(({ why, amount }) => [why, amount])).toEqual([
      ['coins', '9000'],
      ['loan', '-200'],
    ]);
    expect(place.mayLeave).toBe('300');
    expect(shown.holdings.filter(({ asset }) => asset === 'BTC').map(({ cents }) => cents)).toEqual(['9000']);
    expect(totalOf(shown.holdings.map(({ cents }) => cents ?? null))).toBe('9100');
  });

  // Catches: "Dollars in trading $7,505.09" on Home beside $7,605.34 in Money, and no word of the $100.25 between them (#21737). And, where as much is
  // borrowed as lies there, neither the dollars nor the debt.
  it('keeps the dollars that lie there and the loan beside each other, to the cent of Money', () => {
    for (const [lies, owed, there, loan, own] of [
      ['7605.34', '100.25', '7605.34', '100.25', '7505.09'],
      ['200', '200', '200', '200', '0'],
      ['50', '200', '50', '200', '-150'],
      ['300.004', '100.004', '300.01', '100.01', '200'],
    ] as const) {
      const have = haveOf(seen({ coins: coins(lies), leaves: lies, owed }), NOW),
        shown = written(have),
        dollars = shown.holdings.filter(({ asset }) => asset === 'USDC');
      expect(dollars).toHaveLength(1);
      expect([liesThere(dollars[0]!), dollars[0]!.borrowed, dollars[0]!.value]).toEqual([
        there,
        { amount: owed, cents: loan },
        str(sub(dec(lies)!, dec(owed)!)),
      ]);
      expect(dollars[0]!.cents).toBe(own);
      expect(trades({ ...have, ...shown }).stuck.find(({ why }) => why === 'loan')?.amount).toBe(`-${loan}`);
      expect(have.everything).toBe(totalOf(have.holdings.map(({ value }) => value)));
    }
    const without = written(haveOf(seen({ coins: coins('100'), leaves: '100' }), NOW)).holdings;
    expect(without.every((one) => !('borrowed' in one))).toBe(true);
  });

  // Catches: $1,000.00 written for 1,400 USDC, and $0.00 for the coin of which $400 are owed. Only the total was right.
  it('writes a coin that is owed as a debt beside dollars and coins that keep their own amounts', () => {
    const usdc = { asset: 'USDC', amount: '1400', sure: true };
    const owes = [{ asset: 'HYPE', amount: '10', sure: true }];
    for (const [lies, all, lines] of [
      [[usdc], '1000', [['loan', '-400']]],
      [
        [usdc, { asset: 'BTC', amount: '0.1', sure: true }],
        '10000',
        [
          ['coins', '9000'],
          ['loan', '-400'],
        ],
      ],
      // of 15 that lie there 10 are owed, so 5 are theirs
      [[usdc, { asset: 'HYPE', amount: '15', sure: true }], '1600', [['coins', '200']]],
    ] as const) {
      const have = haveOf(seen({ coins: lies, leaves: '1400', owes }), NOW),
        shown = written(have),
        place = trades({ ...have, ...shown });
      expect([have.everything, place.value, place.mayLeave]).toEqual([all, all, '1400']);
      expect(place.stuck.map(({ why, amount }) => [why, amount])).toEqual(lines);
      for (const one of shown.holdings) expect([one.asset, one.cents]).toEqual([one.asset, one.value]);
    }
  });

  // Catches: "$0 you borrowed" while interest goes on.
  it('never writes a debt smaller than it is', () => {
    for (const [owed, said] of [
      ['0.004', '-0.01'],
      ['200.123456', '-200.13'],
      ['200.12', '-200.12'],
    ] as const) {
      const have = haveOf(seen({ coins: coins('300'), leaves: '300', owed }), NOW);
      const { stuck } = trades({ ...have, ...written(have) });
      expect(stuck.find(({ why }) => why === 'loan')?.amount).toBe(said);
    }
  });
});

const move = (moveId: string, kind: Apart['with'], direction: 'in' | 'out', asset: string, amount: string, debt: string, days: number) => ({
  moveId,
  with: kind,
  direction,
  asset,
  amount,
  debt,
  place: 'loan',
  movedAt: iso(ago(days)),
});

/** What was lent out is theirs, what is owed isn't, so of each move only the interest changes what they have. Two moves of public accounts, to the last digit. */
describe('what Activity says of a loan whose interest the exchange names', () => {
  const told = (kind: Apart['with'], direction: 'in' | 'out', amount: string, interest: string) => {
    const [one] = movedOf({
      ...none,
      apart: [{ moveId: 'm', with: kind, direction, asset: 'USDC', amount, interest, place: '', movedAt: iso(ago(1)) }],
    });
    return [one!.kind, one!.words, one!.more, one!.legs.map(({ amount: by }) => str(by)), one!.fee && str(one!.fee.amount)];
  };
  // Catches: $500 that came and went in the change of the week for somebody who only lent it out and took it back.
  it.each([
    ['loan', 'in', '500', '0', ['apart', 'USDC borrowed', null, [], null]],
    ['loan', 'out', '63.73831119', '0.73831119', ['apart', 'USDC paid back', 'With its interest', ['-0.73831119'], '0.73831119']],
    ['lending', 'out', '500', '0', ['apart', 'USDC lent out', null, [], null]],
    ['lending', 'in', '501.28183898', '1.28183898', ['apart', 'USDC back from lending', 'With what it earned', ['1.28183898'], null]],
  ] as const)('a %s that goes %s with %s counts by its interest alone', (kind, direction, amount, interest, says) => {
    expect(told(kind, direction, amount, interest)).toEqual(says);
  });
});

describe('what Activity and the past say of it', () => {
  /** $200 borrowed, 3 cents of interest, 0.001 BTC sold for $90 of it, and the rest paid back. */
  const apart: Apart[] = [
    move('b', 'loan', 'in', 'USDC', '200', '200', 6),
    move('i', 'interest', 'out', 'USDC', '0.03', '0.03', 4),
    move('s', 'loan', 'out', 'BTC', '0.001', '-90', 3),
    move('r', 'loan', 'out', 'USDC', '110.03', '-110.03', 1),
  ];
  const moved = movedOf({ ...none, apart });
  const words = (id: string) => moved.find((one) => one.id === id);

  it('names each step as what it is, and none as money that came in or went out', () => {
    expect(['b', 'i', 's', 'r'].map((id) => words(id)?.words)).toEqual([
      'USDC borrowed',
      'Interest on what you borrowed',
      'BTC sold to pay back your loan',
      'USDC paid back',
    ]);
    for (const one of moved) expect(one.kind).toBe(one.id === 's' ? 'swap' : 'apart');
  });

  // Catches: a loan counted as a deposit, and interest that nobody can find in the change of the total.
  it('changes the dollars less the debt only by the interest and by a sale', () => {
    const dollars = (id: string) =>
      totalOf((words(id)?.legs ?? []).filter(({ asset }) => asset === 'USDC').map(({ amount }) => str(amount)));
    expect(['b', 'i', 's', 'r'].map(dollars)).toEqual(['0', '-0.03', '90', '0']);
    expect(totalOf(apart.map(({ debt }) => debt ?? null))).toBe('0');
  });

  it('explains a balance with a loan in it to the last digit, and its week adds up', () => {
    // 1,000 were there. The debt is gone, and what it cost is all that is missing.
    const start = { at: -Infinity, worth: d('1000'), made: ZERO },
      drift = driftOf(d('1089.97'), start, moved, ZERO);
    expect(drift).toBe(ZERO);
    const { moments } = past({
      has: [
        { where: 'trading', asset: 'USDC', amount: d('1089.97') },
        { where: 'trading', asset: 'BTC', amount: d('0.099') },
      ],
      worth: d('9999.97'),
      made: madeOf([[8, 5, 2, 0].map((days) => ({ at: iso(ago(days)), value: '0' }))]),
      moved,
      drift,
      price: () => d('90000'),
    });
    const change = changeOf(moments[0]!, moments.at(-1)!);
    expect(change).toEqual(
      expect.objectContaining({ from: '10000', to: '9999.97', deposits: '0', withdrawals: '0', trading: '0', coins: '0', fees: '-0.03' }),
    );
    // Nothing of it lies where nobody counts it.
    expect(change).not.toHaveProperty('apart');
  });
});
