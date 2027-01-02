import { describe, expect, it } from 'vitest';
import { add, roundScaled, str, sub, sumOf, times, ZERO } from '../../../data/decimal';
import type { Change } from '../../plug';
import {
  ago,
  cost,
  d,
  DOLLARS,
  drift,
  fill,
  hash,
  input,
  iso,
  month,
  moved,
  none,
  NOW,
  passed,
  past,
  price,
  result,
  soldOut,
} from './month.testkit';
import { movedOf, type Leg, type Lists, type Moved } from './moved';
import { changeOf, driftOf, feesBefore, listedSince, madeOf, pastOf, readable, saidIn, within } from './past';

describe('the same reading at different cutoffs', () => {
  // Catches: counting the movement at the opening instant twice, or counting the wallet in trading.
  it('adds only trading dollars strictly after the requested time', () => {
    const leg = (where: Leg['where'], asset: string, amount: string): Leg => ({ where, asset, amount: d(amount) });
    const first = { ...moved[0]!, at: ago(2), legs: [leg('trading', 'USDC', '19')] };
    const last = {
      ...moved[1]!,
      at: ago(1),
      legs: [leg('trading', 'USDC', '-0.000000000000000001'), leg('trading', 'ETH', '2'), leg('wallet', 'USDC', '3')],
    };
    const since = listedSince([last, first]);
    expect(since(String(ago(1)))).toBe(ZERO);
    expect(since(String(ago(2)))).toBe(-1n);
    expect(since(String(-Infinity))).toBe(d('18.999999999999999999'));
    expect(since('unknown')).toBe(ZERO);
  });

  // Catches: an unrequested reference period leaking into the chart or an invalid value replacing an earlier price.
  it('uses the final valid value for repeated times and keeps only the requested periods', () => {
    const point = (days: number, value: string) => ({ at: iso(ago(days)), value });
    const reference = [point(3, '5'), point(1, '10'), point(0, '13')];
    const detail = [point(2, '1'), point(2, '2'), point(2, '?'), point(1, '4')];
    expect(madeOf([detail], reference)).toEqual([
      { at: ago(2), until: d('5') },
      { at: ago(1), until: d('3') },
    ]);
  });
});

const partsOf = (one: Change) =>
  str(sumOf([one.deposits, one.withdrawals, one.trading, one.coins, one.funding, one.fees].map((part) => d(part))));
const addsUp = (one: Change) => expect(partsOf(one)).toBe(str(d(one.to) - d(one.from)));

describe('what changed everything a person has', () => {
  // Catches: a split whose parts don't come to the difference, and a move between a person's own places told as money that came in or went out.
  it('splits a month to the last digit', () => {
    const { moments } = past();
    const one = changeOf(moments[0]!, moments.at(-1)!);
    addsUp(one);
    expect(one).toEqual({
      from: '0',
      to: '1017.64',
      deposits: '1000',
      withdrawals: '-30',
      trading: '20',
      coins: '30.05',
      funding: '-0.37',
      fees: '-2.04',
    });
  });

  // Catches: a second count of the fees that says another figure than the change of the same time, or that guesses where the time begins.
  it('knows the fees of a time before any price, as the very sum the change has', () => {
    const before = { ...input, paid: () => null };
    const { moments } = past();
    const says = (range: '1D' | '1W' | '1M' | 'ALL') => {
      const fees = feesBefore(before, range);
      const rows = within({ moments, note: null, stopped: null }, range);
      return [fees === null ? null : str(fees), changeOf(rows[0]!, rows.at(-1)!).fees];
    };
    expect([says('1D'), says('1M'), says('ALL')]).toEqual([
      ['0', '0'],
      ['-2.04', '-2.04'],
      ['-2.04', '-2.04'],
    ]);
    // the ETH was bought between the exchange's last record before the week and the week itself: whether its fee counts, only the whole past can tell
    expect(says('1W')[0]).toBeNull();
    const [late] = moved.filter((one) => one.fee);
    // one paid in a coin whose price nobody knows yet, a move that is missing from the lists, and a part that isn't known so far back
    const inCoin = { ...late!, at: NOW - 60_000, each: undefined, fee: { where: 'trading' as const, asset: 'ETH', amount: d('0.01') } };
    expect(feesBefore({ ...before, moved: [inCoin] }, '1D')).toBeNull();
    expect(str(feesBefore({ ...before, moved: [inCoin], paid: () => d('3000') }, '1D')!)).toBe('-30');
    expect(feesBefore({ ...before, drift: null }, '1M')).toBeNull();
    expect(feesBefore({ ...before, known: [{ from: NOW, words: 'TEST' }] }, '1M')).toBeNull();
  });

  // Catches: parts that add up over the whole range and not up to a moment in the middle of it, where a finger stands on the line.
  it('adds up between any two moments', () => {
    const { moments } = past();
    for (const a of moments) for (const b of moments) if (a.t < b.t) addsUp(changeOf(a, b));
    expect(moments.map((one) => str(one.worth))).toEqual([
      '0',
      '1000',
      '1000',
      '1007.22',
      '1018.8',
      '1018.59',
      '1047.64',
      '1017.64',
      '1017.64',
    ]);
  });

  it('starts a range at the last moment recorded before it, or at the first of all', () => {
    expect(within(past(), '1W')[0]!.t).toBe(ago(9));
    expect(within(past(), '1Y')[0]!.t).toBe(ago(25));
  });

  // Catches: a deposit the lists don't have yet told as a gain of the open trades.
  it('says it doesn’t know when the lists don’t explain the balance', () => {
    expect(drift).toBe(ZERO);
    const missing = driftOf(DOLLARS + d('250'), { at: -Infinity, worth: ZERO, made: result }, moved, ZERO);
    expect(missing).toBeNull();
    expect(pastOf({ ...input, drift: missing })).toMatchObject({ why: expect.stringContaining('is unknown') });
    // what the open trades made since the last record is no missing move
    expect(driftOf(DOLLARS + d('3'), { at: -Infinity, worth: ZERO, made: result }, moved, d('1000'))).toBe(d('3'));
  });

  // Catches: a coin without a price for that day counted as nothing, which would read as a gain of its whole worth.
  // Catches: 300 dollars that ETH "made" when they were exchanged for it, only because the dollars of that wallet can't be read just now.
  it.each([
    { dark: 'USDC', wallet: { asset: 'ETH', amount: d('0.1') }, worth: '978.69', coins: '60.1' },
    { dark: 'ETH', wallet: { asset: 'USDC', amount: d('669') }, worth: '1317.64', coins: '30.05' },
  ])('makes no gain of a swap whose $dark can’t be read', ({ dark, wallet, worth, coins }) => {
    const legs = dark === 'USDC' ? { out: ['USDC', '300'], in: ['ETH', '0.1'] } : { out: ['ETH', '0.1'], in: ['USDC', '300'] };
    const swap = [passed('out', legs.out[0]!, legs.out[1]!, 5, hash('e')), passed('in', legs.in[0]!, legs.in[1]!, 5, hash('e'))];
    const all = movedOf({ ...month, passed: [...month.passed, ...swap] });
    const has = [...input.has.filter((one) => one.where === 'trading'), { where: 'wallet' as const, ...wallet }];
    const now = (moves: readonly Moved[]) => {
      const { moments } = past({ moved: moves, has, worth: d(worth) });
      return changeOf(moments[0]!, moments.at(-1)!);
    };
    expect(now(readable({ moved: all, dark: JSON.stringify([['Arbitrum', [dark]]]) }))).toMatchObject({ from: '0', to: worth, coins });
    // another network that can't be read changes nothing here
    expect(readable({ moved: all, dark: JSON.stringify([['Base', null]]) }).every((one, i) => one === all[i])).toBe(true);
  });

  // Catches: "Opening balance −$99": a withdrawal to a wallet that can't be read, counted as money that lies there.
  it('counts nothing for what arrived where nobody can look', () => {
    const own = { ...month.left[0]!, status: 'done' as const };
    const wallet = (list: Parameters<typeof movedOf>[0]['passed'], dark: [string, string[] | null][]) =>
      readable({ moved: movedOf({ ...none, left: [own], passed: list }), dark: JSON.stringify(dark) })
        .flatMap((one) => one.legs)
        .filter((leg) => leg.where === 'wallet')
        .map((leg) => leg.amount);
    expect(wallet([], [['Arbitrum', null]])).toEqual([]);
    expect(wallet([], [['Arbitrum', ['USDC']]])).toEqual([]);
    // it is counted where it was seen, and where everything can be read
    const came = passed('in', 'USDC', '99', 5, hash('f'));
    expect(wallet([came], [['Base', null]])).toEqual([d('99')]);
    expect(wallet([], [['Base', ['ETH']]])).toEqual([d('99')]);
    expect(wallet([], [])).toEqual([d('99')]);
  });

  it('goes back only as far as every part is known', () => {
    const { moments } = past({ price: (asset, at) => (at >= ago(3.5) ? price(asset, at) : null) });
    expect(moments[0]!.t).toBe(ago(3));
    expect(past({ known: [{ from: ago(7), words: 'Not listed before then.' }] }).moments[0]!.t).toBe(ago(6));
    expect(pastOf({ ...input, known: [{ from: NOW, words: 'Not recorded.' }] })).toEqual({ why: 'Not recorded.' });
  });
});

// Catches: every day off by the cents that the exchange's record of the futures leaves out: 13.87 where it wrote 14.528 for the whole account (35 of
// 1,064 public accounts on 1 January 2027, $337.84 at the most).
describe('the days the exchange wrote down', () => {
  const at = (days: number, value: string) => ({ at: iso(ago(days)), value });
  const arrived = { arrivalId: 'one', kind: 'deposit' as const, asset: 'USDC-PERP', amount: '1000', arrivedAt: iso(ago(20)) };
  const moves = movedOf({ ...none, arrivals: [arrived] });
  // ten cents more are left out at each change, and nothing was written for the whole of day 7
  const futures = [at(19, '0'), at(10, '29.9'), at(7, '34.8'), at(1, '49.7'), at(0, '49.7')];
  const whole = [at(21, '0'), at(19, '1000'), at(10, '1030'), at(1, '1050'), at(0, '1050')];
  const said = { at: saidIn(whole), of: new Set(futures.map((one) => Date.parse(one.at))), within: d('1') };
  const has = [{ where: 'trading' as const, asset: 'USDC', amount: d('1050') }];
  const drift = driftOf(d('1050'), { at: -Infinity, worth: ZERO, made: d('49.7') }, moves, ZERO);
  // and day 5 was worked out from now, trade by trade: 10 were made since
  const made = [...madeOf([futures]), { at: ago(5), until: sub(d('10'), drift!) }].sort((a, b) => a.at - b.at);
  const all = { ...input, has, worth: d('1050'), made, moved: moves, drift, said };
  const told = (more: Partial<Parameters<typeof past>[0]> = {}) => past({ ...all, ...more }).moments.map((one) => str(one.worth));
  const lists = ['1000', '1029.9', '1034.8', '1040', '1049.7', '1050'];

  it('are worth what it wrote, and nothing was made since where nothing happened', () => {
    expect(told()).toEqual(['1000', '1030', '1035.1', '1040', '1050', '1050']);
    const { moments } = past(all);
    expect(changeOf(moments.at(-2)!, moments.at(-1)!)).toMatchObject({ trading: '0', coins: '0' });
    for (const a of moments) for (const b of moments) if (a.t < b.t) addsUp(changeOf(a, b));
  });
  it('are worth what the lists say where its figure counts something else', () => {
    expect(told({ said: undefined })).toEqual(lists);
    expect(told({ moved: [{ ...moves[0]!, beside: 'vault' }] }), 'a vault beside the account').toEqual(lists);
    const vault = { ...moves[0]!, id: 'later', at: ago(6), legs: [], beside: 'vault' as const };
    expect(told({ moved: [vault, ...moves] }), 'a vault since day 6').toEqual(['1000', '1030', '1034.8', '1040', '1049.7', '1050']);
    expect(told({ unpriced: [{ where: 'trading', asset: 'ETH' }] }), 'a coin nobody has a price of').toEqual(lists);
    const off = { ...said, at: new Map(said.at).set(ago(10), d('900')) };
    expect(told({ said: off })[1], 'further off than what is left out: as the day after it').toBe('1030.2');
  });
  // Catches: a day of $963.39 told as $954.51, because 0.0083 HYPE lay beside the dollars, and one of $135.66 told as $136.96, because most of it lay in
  // a coin (two public accounts, 2 January 2027).
  it('are worth what it wrote also beside a coin, and what its price can explain is put to the coin', () => {
    const beside = (worth: string) => {
      const coin = { where: 'trading' as const, asset: 'ETH', amount: d(worth) };
      const came: Moved = { ...moves[0]!, id: 'coin', at: ago(15), asset: 'ETH', amount: '1', legs: [coin] };
      const at = new Map([...said.at].map(([t, one]) => [t, t >= ago(15) ? one + d(worth) : one]));
      const { moments } = past({
        ...all,
        has: [...has, coin].map((one) => ({ ...one, value: one.amount })),
        moved: [came, ...moves],
        price: () => d('1'),
        worth: d('1050') + d(worth),
        said: { ...said, at },
      });
      for (const a of moments) for (const b of moments) if (a.t < b.t) addsUp(changeOf(a, b));
      const [yesterday, now] = moments.slice(-2).map((one) => ({ ...one }));
      return { worth: moments.map((one) => str(one.worth)), since: changeOf(yesterday!, now!) };
    };
    const little = beside('0.5');
    expect(little.worth).toEqual(['1000', '1030.5', '1035.6', '1040.5', '1050.5', '1050.5']);
    expect(little.since).toMatchObject({ trading: '0', coins: '0' });
    // Two dollars of its price are more than the cents: each written day is exact all the same, and only day 7, of which nothing is written, is not.
    const much = beside('100');
    expect(much.worth).toEqual(['1000', '1130', '1134.8', '1140', '1150', '1150']);
    expect(much.since).toMatchObject({ trading: '0.3', coins: '-0.3' });
    expect(much.since.by?.find((one) => one.asset === 'ETH')).toMatchObject({ exact: '-0.3' });
  });
});

describe('a past asked for again at every new price', () => {
  // Catches: months of moves walked again for each new balance, and the moments of before told after something else of them changed.
  it('looks no price up again for new dollars, and says the same as a fresh one', () => {
    let asked = 0;
    const counted = (asset: string, at: number) => {
      asked += 1;
      return price(asset, at);
    };
    const own = { ...input, price: counted, paid: counted };
    const kept = {};
    const both = (all: typeof own) => {
      const again = pastOf(all, kept);
      const looked = asked;
      expect(again).toEqual(pastOf(all));
      asked = looked;
    };
    both(own);
    expect(asked).toBeGreaterThan(0);

    asked = 0;
    const more = (by: string) => own.has.map((one) => (one.asset === 'USDC' ? { ...one, amount: one.amount + d(by) } : one));
    for (const by of ['1.25', '-40', '0.000001']) both({ ...own, drift: d(by), has: more(by), worth: own.worth + d(by) });
    expect(asked).toBe(0);

    const coins = own.has.map((one) => (one.asset === 'USDC' ? one : { ...one, amount: one.amount + d('0.5') }));
    const other = (asset: string, at: number) => ((one) => one && times(one, d('2')))(price(asset, at));
    for (const changed of [
      { has: coins },
      { made: own.made.slice(1) },
      { moved: own.moved.slice(1) },
      { known: [{ from: ago(7), words: 'Not listed before then.' }] },
      { price: other },
      { paid: other },
      { only: ['trading'] as const },
    ])
      both({ ...own, ...changed });
  });
});

describe('every move once', () => {
  it('joins the two lists that tell a move between a person’s own places', () => {
    const own = moved.filter((one) => one.kind === 'own');
    expect(own.map((one) => [one.id, one.amount, one.state])).toEqual([
      ['withdrawal:7', '99', 'done'],
      [`421614:${hash('b')}`, '700', 'done'],
    ]);
    expect(moved.filter((one) => one.id.startsWith('wallet:')).map((one) => [one.what, one.amount])).toEqual([
      ['withdrawal', '-30'],
      ['deposit', '1000'],
    ]);
  });

  // Catches: a withdrawal nobody answered for, or one that failed, taken off what the person has.
  it('takes nothing off for a withdrawal that failed or has no answer', () => {
    const one = month.left[0]!;
    const all = movedOf({
      ...none,
      left: [
        { ...one, status: 'failed' },
        { ...one, nonce: '8', status: 'pending', unanswered: true },
      ],
    });
    expect(all.map((row) => [row.state, row.legs, row.fee])).toEqual([
      ['on its way', [], null],
      ['failed', [], null],
    ]);
  });

  // Catches: a worthless coin that somebody called "USDC" and sent to everybody, counted as a deposit.
  it('gives no worth to a coin that is only known by its name', () => {
    const all = movedOf({ ...none, passed: [passed('in', 'USDC', '5000', 1, hash('e'), { sure: false })] });
    expect(all).toMatchObject([{ asset: 'Other USDC', legs: [], more: 'It has no price, so it isn’t in your total' }]);
  });
});

// Catches: 8 to 9 cents a send that the network took and no sum of the month told, taken off "Opening balance" instead (intafaced#18148).
describe('what the network took', () => {
  const ether = passed('in', 'ETH', '0.05', 19, hash('f'));
  const costs = [cost(hash('d'), '0.00005183', 2), cost(hash('b'), '0.0001', 18)];
  const lists: Lists = { ...month, passed: [...month.passed, ether], costs };
  const month_ = (of: Lists, left: string) => {
    const all = movedOf(of);
    const wallet = { where: 'wallet' as const, asset: 'ETH', amount: d(left), value: times(d(left), d('3300.5')) };
    const has = [...input.has.map((one) => ({ ...one, value: one.asset === 'ETH' ? d('330.05') : one.amount })), wallet];
    const { moments } = past({ moved: all, has, worth: add(input.worth, wallet.value) });
    return changeOf(moments[0]!, moments.at(-1)!);
  };

  it('is in the fees of the month to the last digit, and in nothing else', () => {
    const [before, now] = [month_({ ...lists, costs: [] }, '0.05'), month_(lists, '0.04984817')];
    addsUp(now);
    // 0.0001 at 3,000 and 0.00005183 at 3,300.5, over the 2.04 of before. The 0.0499 left after the first of them rose by 300.5
    expect(now).toMatchObject({ from: '0', to: '1182.163885085', deposits: '1150', withdrawals: '-30', trading: '20', funding: '-0.37' });
    expect([before.fees, now.fees]).toEqual(['-2.04', '-2.511064915']);
    expect(now.coins).toBe('45.04495');
    // the coin that paid it says its own gain and no loss by the fee
    const own = (one: Change) => Object.fromEntries(one.by!.map(({ where, exact }) => [where, exact]));
    expect([own(before), own(now)]).toEqual([
      { trading: '29.84', wallet: '15.025' },
      { trading: '29.84', wallet: '14.99495' },
    ]);
  });

  // Catches: an unreadable fee becoming a zero in either history or the quick sum.
  it('stops when an unconfirmed network fee enters the wallet history', () => {
    const all = movedOf({ ...lists, costs: [cost(hash('b'), '0', 18, { amount: null })] });
    expect(feesBefore({ ...input, paid: input.price, moved: all }, '1M')).toBeNull();
    expect(past({ moved: all }).stopped).toBe('The network fee is unknown.');
  });

  it('stands once, with what its transaction moved, or on a line of its own', () => {
    const swapped = [passed('out', 'USDC', '30', 1, hash('1')), passed('in', 'ETH', '0.01', 1, hash('1'))];
    const failed = passed('out', 'ETH', '0.02', 1, hash('2'), { failed: true });
    const paid = [
      cost(hash('1'), '0.0001', 1),
      cost(hash('2'), '0.0002', 1),
      cost(hash('3'), '0.0003', 1),
      cost(hash('4'), '0.0004', 1, { failed: true }),
    ];
    const all = movedOf({ ...none, passed: [...swapped, failed], costs: paid });
    const told = all.map((one) => [one.words, one.kind, one.fee && str(one.fee.amount), str(sumOf(one.legs.map((leg) => leg.amount)))]);
    expect(told.sort()).toEqual([
      ['0.02 ETH didn’t leave your wallet', 'out', '0.0002', '-0.0002'],
      ['ETH got', 'swap', null, '0.01'],
      ['Network fee', 'gas', '0.0003', '-0.0003'],
      ['Network fee', 'gas', '0.0004', '-0.0004'],
      ['USDC given', 'swap', '0.0001', '-30.0001'],
    ]);
    expect(
      all
        .filter((one) => one.kind === 'gas')
        .map((one) => one.more)
        .sort(),
    ).toEqual(['For a transaction of your wallet', 'For a transaction that didn’t go through']);
  });

  // Catches: a shop paid out of the wallet and savings at once told as an exchange of dollars for dollars, which nobody made.
  it('is no exchange when a part out of savings came in and left again in one payment', () => {
    const [pool, shop] = [`0x${'5a'.repeat(20)}`, `0x${'5b'.repeat(20)}`];
    const all = movedOf({
      ...none,
      savings: [pool],
      passed: [passed('out', 'USDC', '125.86', 1, hash('1'), { with: shop }), passed('in', 'USDC', '25.86', 1, hash('1'), { with: pool })],
    });
    expect(all.map((one) => [one.words, one.kind, one.more, one.amount]).sort()).toEqual([
      ['USDC moved to your wallet', 'own', 'From savings', '25.86'],
      ['USDC sent', 'out', expect.stringMatching(/^To 0x5b5b/), '-125.86'],
    ]);
  });

  it('costs nothing where the coin it was paid in can’t be read, and the rest of the line stays', () => {
    const [seen] = readable({
      moved: movedOf({ ...none, passed: [month.passed[3]!], costs }),
      dark: JSON.stringify([['Arbitrum', ['ETH']]]),
    });
    expect(seen).toMatchObject({ kind: 'out', words: 'USDC sent', fee: null, legs: [{ asset: 'USDC', amount: d('-30') }] });
  });
});

// Catches: on Home a coin that was bought and partly sold on one day beside a sum of that day that the lines don't come to: its fee counted twice, the
// sold part left out, or each line rounded for itself.
describe('what each coin did in a day', () => {
  const deposit = { arrivalId: 'a', kind: 'deposit', asset: 'USDC-PERP', amount: '10000', arrivedAt: iso(ago(9)) } as const;
  /** 10 SOL held all day. On it 0.02 BTC bought and 0.007 of it sold, 0.5 ETH bought and all of it sold, and a futures trade closed. */
  const lists: Lists = {
    ...none,
    arrivals: [deposit],
    fills: [
      fill('SOL-USDC', 'buy', '10', '140', 5, null, '0.97'),
      fill('BTC-USDC', 'buy', '0.02', '90000', 0.8, null, '1.25'),
      fill('ETH-USDC', 'buy', '0.5', '3000', 0.7, null, '1.04'),
      fill('BTC-USDC', 'sell', '0.007', '91234.5', 0.5, null, '0.4373'),
      fill('ETH-USDC', 'sell', '0.5', '2990', 0.4, null, '1.0365'),
      fill('XRP-PERP', 'buy', '100', '2', 0.6, '0', '0.12'),
      fill('XRP-PERP', 'sell', '100', '2.2', 0.3, '20', '0.1433'),
    ],
  };
  const NOWS: Record<string, string> = { SOL: '151.2345', BTC: '90555.55', ETH: '2985.1' };
  const day = (all: readonly Moved[], now: Record<string, string>, had: Record<string, string>) => {
    const lie = new Map<string, Leg>();
    for (const leg of all.flatMap((one) => one.legs)) {
      const name = `${leg.where} ${leg.asset}`;
      lie.set(name, { ...leg, amount: (lie.get(name)?.amount ?? ZERO) + leg.amount });
    }
    const made = sumOf(all.filter((one) => one.kind === 'perp').map((one) => one.closed - (one.fee?.amount ?? ZERO)));
    // the exchange pays a futures trade into the same dollars, and the move itself says so
    const has = [...lie.values()].map((one) => ({
      ...one,
      value: one.asset === 'USDC' ? one.amount : times(one.amount, d(now[one.asset]!)),
    }));
    const found = pastOf({
      ...input,
      has: has.filter((one) => one.amount !== ZERO),
      worth: sumOf(has.map((one) => one.value)),
      made: madeOf([
        [
          { at: iso(ago(10)), value: '0' },
          { at: iso(ago(1)), value: '0' },
          { at: iso(NOW), value: str(made) },
        ],
      ]),
      moved: all,
      drift: ZERO,
      price: (asset, at) => d(at >= NOW ? now[asset]! : had[asset]!),
    });
    if ('why' in found) throw new Error(found.why);
    const rows = within(found, '1D');
    return changeOf(rows[0]!, rows.at(-1)!);
  };
  const cents = (value: bigint) => roundScaled(value, 2);

  it('comes to the sum of the day to the cent, for a coin bought and partly sold on it', () => {
    const one = day(movedOf(lists), NOWS, { SOL: '150', BTC: '1', ETH: '1' });
    // BTC: 0.013 × 90,555.55 now, 638.6415 for the sold part, less 1,800 paid and 1.7073 of fees. ETH: 1,495 less 1,500 and 2.0965.
    expect(Object.fromEntries(one.by!.map(({ asset, made, exact, had }) => [asset, [made, exact, had]]))).toEqual({
      SOL: ['12.34', '12.345', '1500'],
      BTC: ['14.16', '14.15635', '1800'],
      ETH: ['-7.1', '-7.0965', '1500'],
    });
    // the coins 19.40485 with their fees of 3.8038 inside, the futures trade 20 less 0.2833: 19.40 and 19.72
    expect(one).toMatchObject({ trading: '20', coins: '23.20865', fees: '-4.0871', funding: '0' });
    const sum = cents(sumOf([d(one.trading), d(one.coins), d(one.funding), d(one.fees)]));
    expect(str(sum)).toBe('39.12');
    expect(str(sub(sum, sumOf(one.by!.map((x) => d(x.made)))))).toBe('19.72');
  });

  // Catches: −$9.43 on Home beside −$9.42 in Activity and in the search, for the same coin that was bought and sold out.
  it('says of a coin that is sold out what every other screen says', () => {
    const one = day(movedOf({ ...none, arrivals: [deposit], fills: soldOut }), { XRP: '0.81' }, { XRP: '0.79' });
    expect(one.by!.map(({ asset, made, exact }) => [asset, made, exact])).toEqual([['XRP', '-9.42', '-9.421458']]);
    expect(str(sumOf([d(one.trading), d(one.coins), d(one.funding), d(one.fees)]))).toBe('-9.885966');
  });

  // Catches: +0.5 % beside a coin that rose 1 %, because it went from trading to their own wallet that day and counted in both.
  it('counts a coin that went from one of their places to another once', () => {
    const fills = [fill('BTC-USDC', 'buy', '0.05', '80000', 5, null, '0.99')];
    const [held, bought] = movedOf({ ...none, arrivals: [deposit], fills }).toSorted((a, b) => a.at - b.at) as [Moved, Moved];
    const legs = (['trading', 'wallet'] as const).map((where) => ({
      where,
      asset: 'BTC',
      amount: d(where === 'wallet' ? '0.05' : '-0.05'),
    }));
    const gone: Moved = { ...bought, id: 'gone', at: ago(0.5), kind: 'own', what: 'transfer', legs, fee: null, each: undefined };
    const one = day([held, bought, gone], { BTC: '90900' }, { BTC: '90000' });
    const total = (of: 'made' | 'exact' | 'had') => str(sumOf(one.by!.map((x) => d(x[of]))));
    expect([total('made'), total('exact'), total('had')]).toEqual(['45', '45', '4500']);
    expect(one).toMatchObject({ coins: '45', deposits: '0', withdrawals: '0', fees: '0' });
  });

  it('stays within a cent of what each coin did, whatever the day was', () => {
    let seed = 7;
    const any = (from: number, to: number, places: number) => {
      seed = (seed * 48271) % 2147483647;
      return (from + (seed / 2147483647) * (to - from)).toFixed(places);
    };
    for (let round = 0; round < 200; round++) {
      const coins = ['SOL', 'BTC', 'ETH', 'UNI', 'DOT'];
      const fills = coins.flatMap((asset, i) => {
        const [size, most] = [any(1, 9, 4), any(0.05, 0.95, 2)];
        const buy = fill(`${asset}-USDC`, 'buy', size, any(20, 40, 3), 0.9 - i / 100, null, any(0.01, 0.4, 6));
        return [buy, fill(`${asset}-USDC`, 'sell', str(times(d(size), d(most))), any(20, 40, 3), 0.5 - i / 100, null, any(0.01, 0.4, 6))];
      });
      const now = Object.fromEntries(coins.map((asset) => [asset, any(20, 40, 5)]));
      const one = day(movedOf({ ...none, arrivals: [deposit], fills }), now, Object.fromEntries(coins.map((asset) => [asset, '1'])));
      const exact = coins.map((asset) => {
        const own = fills.filter((x) => x.symbol.startsWith(asset));
        const paid = own.map((x) => {
          const worth = times(d(x.amount), d(x.price));
          return (x.side === 'buy' ? -worth : worth) - d(x.venueFee!) - d('0.01');
        });
        const left = sub(d(own[0]!.amount), d(own[1]!.amount));
        return [asset, sumOf([...paid, times(left, d(now[asset]!))])] as const;
      });
      for (const [asset, was] of exact) {
        const off = d(one.by!.find((x) => x.asset === asset)!.made) - was;
        expect(off < d('0.01') && off > -d('0.01'), `${asset}, day ${round}`).toBe(true);
      }
      expect(str(sumOf(one.by!.map((x) => d(x.made))))).toBe(str(cents(sumOf(exact.map(([, was]) => was)))));
    }
  });
});
