import { describe, expect, it } from 'vitest';
import { add, dec, roundScaled, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Account, Dec } from '../../plug';
import type { Place, Way, Where } from '../../plug/money';
import { inTrading } from '../../ui/desk/core';
import { previewOf } from '../moves/sending/ways';
import { behindOf, shared, tradesInCents, withLoans, written } from './cents';
import { haveOf, type Coin, type Have, type Kept, type Seen } from './have';

const PRICES: Record<string, string> = { USDC: '1', ETH: '1703.77', BTC: '90123.45', HYPE: '27.183', SOL: '131.0049', PURR: '0.0731' };
const COINS = Object.keys(PRICES).filter((one) => one !== 'USDC');

/** The same made-up numbers each time, so that an account that fails is found again by its number. */
function dice(seed: number) {
  let state = seed + 1;
  const next = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) | 0;
    return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32;
  };
  const whole = (below: number) => Math.floor(next() * below);
  /** Mostly crumbs, where a cent shows, and now and then a fortune. Six decimals, as a dollar here has them. */
  const amount = (): Dec => str(BigInt(whole([900, 90_000, 9_000_000, 2_000_000_000][whole(4)]!)) * 10n ** 12n);
  return { whole, amount, maybe: (part: number) => next() < part };
}
const coin = (asset: string, amount: Dec): Coin => ({ asset, amount, sure: true });
function seenOf(seed: number): Seen & { readonly equity: Dec; readonly other: Dec; readonly apart: Dec } {
  const { whole, amount, maybe } = dice(seed);
  const now = 1_000;
  const some = (most: number): Coin[] =>
    COINS.filter(() => maybe(most / COINS.length)).map((asset) => {
      const worth = dec(amount())!;
      return coin(asset, str((worth * 10n ** 18n) / dec(PRICES[asset]!)!));
    });
  const [equity, other, apart] = [amount(), maybe(0.3) ? amount() : '0', maybe(0.2) ? amount() : '0'];
  const kept = (n: number): Kept[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `${i}`,
      words: `${i}`,
      market: `M${i}`,
      amount: amount(),
      free: { words: '', draft: {} as never },
    }));
  const dollars = add(dec(equity)!, dec(other)!);
  return {
    equity,
    other,
    apart,
    address: '0x',
    exchange: '',
    copied: maybe(0.1),
    trading: {
      value: {
        coins: [coin('USDC', str(dollars)), ...some(3)],
        ...(apart === '0' ? {} : { separate: [coin('USDC', apart)] }),
        leaves: maybe(0.1) ? null : str((dollars * BigInt(whole(101))) / 100n),
        ...(other === '0' ? {} : { forCoins: other }),
        stays: maybe(0.1),
        apart: [],
        positions: kept(whole(6)),
        orders: kept(whole(4)),
      },
      at: now,
    },
    wallet: [
      { chainId: 1, name: 'One', coins: { value: [coin('USDC', amount()), ...some(3)], at: now }, unread: [], gas: 'ETH' },
      { chainId: 2, name: 'Two', coins: { value: some(2), at: now }, unread: [], gas: maybe(0.5) ? 'BTC' : null },
    ],
    spending: maybe(0.4)
      ? { value: { label: 'Card', coins: [coin('USDC', amount())], leaves: maybe(0.5) ? [coin('USDC', amount())] : null }, at: now }
      : null,
    between: {
      value: Array.from({ length: whole(3) }, (_, i) => ({
        id: `${i}`,
        to: (['trading', 'wallet', 'spending'] as const)[whole(3)]!,
        asset: maybe(0.7) ? 'USDC' : 'ETH',
        amount: amount(),
      })),
      at: now,
    },
    price: (asset) => PRICES[asset] ?? null,
    change: () => null,
    name: () => null,
  };
}
const partial = <T>(some: Partial<T>): T => some as T;
const cents = (of: Scaled) => roundScaled(of, 2);
const sum = (all: readonly (Dec | null | undefined)[]) => sumOf(all.map((one) => dec(one) ?? ZERO));
const lies = (all: Pick<Have, 'holdings'>, where: Where) => all.holdings.filter((one) => one.where === where && !one.onItsWay);
const apartBy = (a: Dec | null | undefined, b: Dec | null | undefined) => {
  const off = sub(dec(a)!, dec(b)!);
  return off < ZERO ? -off : off;
};
/** `expect(is, at).toBe(should)`, for the many thousand comparisons of every account: `expect` is only asked for one that doesn't hold, and says so. */
function same<T extends Dec | Scaled | boolean>(is: T | null | undefined, should: T | null | undefined, at: string): void {
  if (!Object.is(is, should)) expect(is, at).toBe(should);
}

describe('what a person has, as it is written', () => {
  const accounts = Array.from({ length: 4_000 }, (_, seed) => {
    const seen = seenOf(seed);
    const have = haveOf(seen, 1_000);
    return { seed, seen, have, says: written(have) };
  });

  it('comes to its sum to the cent, from the total down to the last line', () => {
    let missed = 0;
    for (const { seed, have, says } of accounts) {
      const all = `account ${seed}`;
      const places = says.places.filter((one) => !one.aside);
      const ways = says.holdings.filter((one) => one.onItsWay && !one.aside);
      const total = cents(dec(have.everything) ?? sum(have.holdings.filter((one) => !one.aside).map((one) => one.value)));
      same(add(sum(places.map((one) => one.value)), sum(ways.map((one) => one.cents))), total, all);
      same(sum(says.holdings.filter((one) => !one.aside).map((one) => one.cents)), total, all);
      if (cents(sum(have.places.map((one) => str(cents(dec(one.value)!))))) !== cents(sum(have.places.map((one) => one.value)))) missed++;
      for (const place of says.places) {
        const at = `${all}, ${place.where}`;
        const held = sum(place.stuck.map((one) => one.amount));
        same(add(dec(place.mayLeave)!, held), dec(place.value), at);
        same(sum(lies(says, place.where).map((one) => one.cents)), dec(place.value), at);
        for (const { parts, amount, words } of place.stuck)
          if (parts) same(sum(parts.map((one) => one.amount)), dec(amount), `${at}: ${words}`);
      }
    }
    // rounded each for itself, many of these accounts would miss their sum
    expect(missed).toBeGreaterThan(400);
  });

  // Catches: rows that come to another sum than the total above them once something is lent out or owed (#19586), and a sale of what isn't at hand.
  it('comes to its sum to the cent with what is lent out and less what is owed', () => {
    let below = 0;
    for (let seed = 0; seed < 1_500; seed++) {
      const { amount, maybe } = dice(seed + 10_000);
      const seen = seenOf(seed);
      if (!('value' in seen.trading)) continue;
      const loans = ['USDC', 'HYPE', 'ETH'].flatMap((asset) =>
        maybe(0.6) ? [{ asset, lent: maybe(0.6) ? amount() : '0', owed: maybe(0.6) ? amount() : '0' }] : [],
      );
      const have = haveOf({ ...seen, trading: { ...seen.trading, value: { ...seen.trading.value, loans } } }, 1_000);
      const says = written(have);
      const at = `account ${seed}`;
      const rows = withLoans(says);
      const place = says.places[0]!;
      const total = cents(dec(have.everything) ?? sum(rows.filter((one) => !one.aside).map((one) => one.value)));
      same(sum(rows.filter((one) => !one.aside).map((one) => one.cents)), total, at);
      same(sum(rows.filter((one) => one.where === 'trading' && !one.onItsWay).map((one) => one.cents)), dec(place.value), at);
      same(add(dec(place.mayLeave)!, sum(place.stuck.map((one) => one.amount))), dec(place.value), at);
      for (const { parts, amount: whole, words } of place.stuck)
        if (parts) same(sum(parts.map((one) => one.amount)), dec(whole), `${at}: ${words}`);
      // what is at hand is the very same as without a loan, and each row says how much of it isn't
      expect(
        says.holdings.map((one) => [one.asset, one.where, one.amount, one.value]),
        at,
      ).toEqual(haveOf(seen, 1_000).holdings.map((one) => [one.asset, one.where, one.amount, one.value]));
      for (const { asset, lent, owed } of loans) {
        const net = sub(dec(lent)!, dec(owed)!);
        const row = rows.find((one) => one.asset === asset && one.where === 'trading' && !one.onItsWay);
        const here = says.holdings.find((one) => one.asset === asset && one.where === 'trading' && !one.onItsWay);
        same(dec(row?.amount) ?? ZERO, add(dec(here?.amount) ?? ZERO, net), `${at}: ${asset}`);
        if (row?.loan) same(dec(row.loan.amount), net, `${at}: ${asset}`);
        if (row && dec(row.amount)! < ZERO) below++;
      }
    }
    expect(below).toBeGreaterThan(100);
  });

  it('gives a coin in trading one amount, in the list of coins and among what can’t leave', () => {
    for (const { seed, says } of accounts)
      for (const part of says.places[0]!.stuck.find((one) => one.why === 'coins')?.parts ?? [])
        same(part.amount, lies(says, 'trading').find((one) => one.asset === part.id)!.cents, `account ${seed}: ${part.id}`);
  });

  it('says of trading what the desk says of it, which knows no other place', () => {
    let split = 0;
    for (const { seed, seen, have, says } of accounts) {
      const { equity, other, apart } = seen;
      const account = partial<Account>({
        equity,
        inTrading: have.places[0]!.value,
        ...(other === '0' ? {} : { forCoins: { all: other, free: other } }),
        ...(apart === '0' ? {} : { separateDollars: apart }),
      });
      const desk = inTrading(account);
      const place = says.places[0]!;
      same(apartBy(place.value, str(cents(dec(desk.all)!))) <= dec('0.01')!, true, `account ${seed}`);
      if (dec(place.value) !== cents(dec(desk.all)!)) continue;
      const alone = haveOf({ ...seen, wallet: [], spending: null, between: { value: [], at: 1_000 }, copied: false }, 1_000);
      const behind = (all: readonly Place[]) => all[0]!.stuck.find((one) => one.why === 'positions')?.parts;
      expect(behind(written(alone).places), `account ${seed}`).toEqual(behind(says.places));
      const coins = desk.parts.find((one) => one.name === 'Coins');
      if (coins) split++;
      same(dec(place.stuck.find((one) => one.why === 'coins')?.amount) ?? ZERO, dec(coins?.cents) ?? ZERO, `account ${seed}`);
    }
    expect(split).toBeGreaterThan(400);
  });

  it('stays beside what it exactly is, below zero never, and keeps the exact worth of a coin', () => {
    const near = dec('0.03')!;
    for (const { seed, have, says } of accounts) {
      const all = `account ${seed}`;
      const odd = says.holdings.filter(
        (one, i) => one.value !== have.holdings[i]!.value || apartBy(one.cents, one.value) > near || dec(one.cents)! < ZERO,
      );
      expect(odd, all).toEqual([]);
      says.places.forEach((place, i) => {
        const was: Place = have.places[i]!;
        same(apartBy(place.value, was.value) <= near, true, `${all}: ${place.where} ${was.value} as ${place.value}`);
        same(apartBy(place.mayLeave, was.mayLeave) <= near, true, `${all}: ${place.where} may leave ${was.mayLeave} as ${place.mayLeave}`);
        same(dec(place.mayLeave)! >= ZERO, true, all);
      });
    }
  });

  it('writes the dollars that can leave trading as the form does, wherever something else can take the cent', () => {
    let kept = 0;
    let all = 0;
    for (const { have, says } of accounts) {
      const [was, now] = [have.places[0]!, says.places[0]!];
      if (!was.stuck.some((one) => one.why !== 'coins' && dec(one.amount)! >= dec('0.05')!)) continue;
      all++;
      if (dec(now.mayLeave) === cents(dec(was.mayLeave)!)) kept++;
    }
    expect(all).toBeGreaterThan(400);
    expect(kept).toBe(all);
  });
});

describe('the margin of a trade on the desk', () => {
  const trade = (id: string, amount: Dec): Kept => ({
    id,
    words: id,
    market: `${id}-PERP`,
    amount,
    free: { words: '', draft: {} as never },
  });
  const account = (dollars: Dec, leaves: Dec, positions: readonly Kept[]) =>
    haveOf(
      {
        ...seenOf(1),
        trading: { value: { coins: [coin('USDC', dollars)], leaves, stays: false, apart: [], positions, orders: [] }, at: 1_000 },
      },
      1_000,
    );
  it('stands there in the cents of Money, and they come to what is held', () => {
    const positions = [trade('BTC', '1493.8751'), trade('ETH', '1201.5649')];
    const have = account('10039.0179', '7343.5779', positions);
    expect(behindOf(have, positions)).toEqual({ 'BTC-PERP': '1493.88', 'ETH-PERP': '1201.56' });
    expect(written(have).places[0]).toMatchObject({ value: '10039.02', mayLeave: '7343.58' });
  });
  // Catches: what is left behind a trade told as its margin, once a loss has eaten into it ($20 for a margin of $50)
  it('isn’t told by what is left for it, where the account no longer covers every margin', () => {
    const positions = [trade('BTC', '100'), trade('ETH', '50')];
    expect(behindOf(account('120', '0', positions), positions)).toEqual({ 'BTC-PERP': '100' });
    expect(behindOf(account('10', '0', [trade('SOL', '40')]), [trade('SOL', '40')])).toEqual({});
  });
});

describe('sending all of a place that stands in whole cents', () => {
  const way = partial<Way>({
    id: 'w',
    from: 'wallet',
    to: 'trading',
    asset: 'USDC',
    least: '1',
    fee: '0',
    legs: 1,
    off: null,
    dangers: [],
    takes: 60,
  });
  const from = (most: Dec, amount: Dec, value: Dec) =>
    previewOf(
      { do: 'move', from: 'wallet', to: 'trading', asset: 'USDC', amount },
      { ...way, most },
      {
        places: [partial<Place>({ where: 'wallet', value, read: 'known' })],
      },
    );
  it('takes the last digit along and leaves nothing, never less than nothing', () => {
    expect(from('40.004', 'all', '40')).toMatchObject({ amount: '40.004', from: { before: '40', after: '0' }, problems: [] });
    expect(from('40.004', '50', '40')).toMatchObject({ from: { after: '-10' }, problems: [{ weight: 'stops' }] });
  });
});

describe('a sum that is shared out', () => {
  const of = (...all: readonly string[]) => all.map((one) => ({ of: dec(one)!, last: 0 }));
  it('gives the cent to whoever was closest to it', () => {
    expect(shared(of('7343.5779', '0.6651', '2695.4392'), dec('10039.68')!).map(str)).toEqual(['7343.58', '0.66', '2695.44']);
  });
  it('gives nothing to a part that is nothing, and leaves a debt a debt', () => {
    expect(shared(of('0', '0.004', '0.004'), dec('0.01')!).map(str)).toEqual(['0', '0.01', '0']);
    expect(shared(of('-5.004', '9.008'), dec('4')!).map(str)).toEqual(['-5.01', '9.01']);
  });
});

describe('the open profit of each trade', () => {
  const says = (profits: readonly Dec[]) => {
    const rows = tradesInCents(profits.map((profit) => ({ profit })));
    return { rows, sum: add0(rows.map((one) => one.cents)), whole: str(roundScaled(sumOf(profits.map((one) => dec(one)!)), 2)) };
  };
  const add0 = (all: readonly Dec[]) => str(sumOf(all.map((one) => dec(one)!)));

  // Seen on 25 December: "Open trades +$148.37" over +$148.08 and +$0.30.
  it('comes to the figure above two trades that round the same way', () => {
    const { rows, sum, whole } = says(['148.075', '0.296']);
    expect(whole).toBe('148.37');
    expect(sum).toBe(whole);
    expect(rows.map((one) => one.profit)).toEqual(['148.075', '0.296']);
  });

  it('holds for gains and losses, is never a cent away, and turns no gain into a loss', () => {
    for (let seed = 0; seed < 300; seed += 1) {
      const { whole, amount, maybe } = dice(seed);
      const profits = Array.from({ length: 1 + whole(9) }, () => (maybe(0.1) ? '0' : maybe(0.5) ? amount() : str(-dec(amount())!)));
      const { rows, sum, whole: above } = says(profits);
      expect(sum).toBe(above);
      for (const { profit, cents } of rows) {
        const [is, written] = [dec(profit)!, dec(cents)!];
        const off = sub(is, written);
        expect(off < dec('0.01')! && off > -dec('0.01')!).toBe(true);
        expect(is === ZERO ? written === ZERO : is > ZERO ? written >= ZERO : written <= ZERO).toBe(true);
      }
    }
  });
});
