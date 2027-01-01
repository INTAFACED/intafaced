import { describe, expect, it } from 'vitest';
import { usd } from '@intafaced/spendable';
import { add, dec, roundScaled, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Account, Dec } from '../../plug';
import type { Place, Way, Where } from '../../plug/money';
import { inTrading } from '../../ui/desk/core';
import { previewOf } from '../moves/sending/ways';
import { sharedCents as shared } from '../../base/cents.ts';
import { behindOf, tradesInCents, written } from './cents';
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
/** The same for two lists or objects: `expect(is, at).toEqual(should)`. What is found the same here is the same there too. */
function alike(is: unknown, should: unknown): boolean {
  if (Object.is(is, should)) return true;
  if (typeof is !== 'object' || typeof should !== 'object' || is === null || should === null) return false;
  if (Object.getPrototypeOf(is) !== Object.getPrototypeOf(should)) return false;
  if (!Array.isArray(is) && Object.getPrototypeOf(is) !== Object.prototype) return false;
  const [a, b] = [Object.keys(is), Object.keys(should)];
  const [mine, other] = [is as Record<string, unknown>, should as Record<string, unknown>];
  return a.length === b.length && a.every((key) => Object.hasOwn(other, key) && alike(mine[key], other[key]));
}

const accounts = Array.from({ length: 4_000 }, (_, seed) => {
  const seen = seenOf(seed);
  const have = haveOf(seen, 1_000);
  return { seed, seen, have, says: written(have) };
});

describe('what a person has, as it is written', () => {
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
        // The part of a cent that can't leave stands with what is held. Where nothing is, or only what reads as $0.00, the place alone has it,
        // and the cents that the total may have given to the place.
        const off = sub(dec(place.value)!, add(dec(place.mayLeave)!, held));
        const holds = have.places
          .find((one) => one.where === place.where)!
          .stuck.some((one) => one.why !== 'coins' && cents(dec(one.amount)!) !== ZERO);
        same(off === ZERO || (!holds && off > ZERO && off <= dec('0.03')!), true, `${at}: ${str(off)} apart`);
        same(sum(lies(says, place.where).map((one) => one.cents)), dec(place.value), at);
        for (const { parts, amount, words } of place.stuck)
          if (parts) same(sum(parts.map((one) => one.amount)), dec(amount), `${at}: ${words}`);
      }
    }
    // rounded each for itself, many of these accounts would miss their sum
    expect(missed).toBeGreaterThan(400);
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
      const [here, there] = [behind(written(alone).places), behind(says.places)];
      if (!alike(here, there)) expect(here, `account ${seed}`).toEqual(there);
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
      if (odd.length > 0) expect(odd, all).toEqual([]);
      says.places.forEach((place, i) => {
        const was: Place = have.places[i]!;
        same(apartBy(place.value, was.value) <= near, true, `${all}: ${place.where} ${was.value} as ${place.value}`);
        same(apartBy(place.mayLeave, was.mayLeave) <= near, true, `${all}: ${place.where} may leave ${was.mayLeave} as ${place.mayLeave}`);
        same(dec(place.mayLeave)! >= ZERO, true, all);
      });
    }
  });

  // Catches: "Can leave now $817.56" over a form that lets $817.55 go, because the cent that the other lines miss was given to what can leave.
  it('writes what can leave a place as the form does, and never a cent more than there is', () => {
    let all = 0;
    let up = 0;
    for (const { seed, have, says } of accounts) {
      have.places.forEach((was, i) => {
        const [is, may] = [dec(was.mayLeave)!, dec(says.places[i]!.mayLeave)!];
        if (is <= ZERO) return same(may, ZERO, `account ${seed}: ${was.where}`);
        same(may <= is, true, `account ${seed}: ${was.where} may leave ${was.mayLeave} as ${str(may)}`);
        all++;
        if (cents(is) > is) up++;
        // a cent less only where the place itself is written a cent lower: more than all of it can't leave
        const down = roundScaled(is, 2, 'down');
        same(
          may === down || (may < down && may === dec(says.places[i]!.value)),
          true,
          `account ${seed}: ${was.where} ${was.mayLeave} as ${str(may)}`,
        );
      });
    }
    expect(all).toBeGreaterThan(400);
    // to the nearest cent, many of these would have been promised more than there is
    expect(up).toBeGreaterThan(400);
  });
});

describe('a transfer between two own places', () => {
  const of = (dollars: Dec, ...moves: readonly Dec[]) => {
    const between = moves.map((amount, i) => ({ id: `${i}`, to: (['spending', 'wallet'] as const)[i]!, asset: 'USDC', amount }));
    const own = { coins: [coin('USDC', dollars)], leaves: dollars, stays: false, apart: [], positions: [], orders: [] };
    const have = haveOf(
      {
        ...seenOf(1),
        copied: false,
        wallet: [],
        spending: null,
        trading: { value: own, at: 1_000 },
        between: { value: between, at: 1_000 },
      },
      1_000,
    );
    const says = written(have);
    const ways = says.holdings.filter((one) => one.onItsWay).map((one) => one.cents!);
    const places = says.places.map((one) => one.value);
    return { ways, places, sum: str(sum([...ways, ...places])), total: str(cents(dec(have.everything)!)) };
  };
  // Catches: "On its way $146.96" on Money beside the payday's own $146.95 (#22181), because the transfer took the cent that the sum misses.
  it('reads as it does in its own line, and the parts still come to the total', () => {
    expect(of('10931.054', '146.951638')).toMatchObject({ ways: ['146.95'], sum: '11078.01', total: '11078.01' });
    expect(of('10931', '146.954', '20.004')).toMatchObject({ ways: ['20', '146.95'], sum: '11097.96', total: '11097.96' });
  });
  it('takes the cent only where no place has anything', () => {
    expect(of('0', '146.954', '20.004')).toMatchObject({ sum: '166.96', total: '166.96' });
  });
  it('is never moved by a cent in any account where something lies in a place', () => {
    let all = 0;
    for (const { seed, have, says } of accounts) {
      if (!have.places.some((one) => !one.aside && dec(one.value)! > dec('1')!)) continue;
      for (const one of says.holdings.filter((h) => h.onItsWay && !h.aside)) {
        same(dec(one.cents), cents(dec(one.value)!), `account ${seed}`);
        all++;
      }
    }
    expect(all).toBeGreaterThan(400);
  });
});

describe('what the exchange or a partner keeps back', () => {
  const placeOf = (where: 'trading' | 'spending', value: Dec, leaves: Dec, behind: Dec = '0', words?: string): Place =>
    written(
      haveOf(
        {
          ...seenOf(1),
          copied: false,
          wallet: [],
          between: { value: [], at: 1_000 },
          spending:
            where === 'spending'
              ? { value: { label: 'Card', coins: [coin('USDC', value)], leaves: [coin('USDC', leaves)] }, at: 1_000 }
              : null,
          trading: {
            value: {
              coins: where === 'trading' ? [coin('USDC', value)] : [],
              leaves,
              stays: false,
              apart: [],
              positions: [{ id: 'BTC', words: 'BTC', market: 'BTC-PERP', amount: behind, free: { words: '', draft: {} as never } }],
              orders: [],
              ...(words ? { because: [{ what: 'trade' as const, market: 'BTC-PERP', words }] } : {}),
            },
            at: 1_000,
          },
        },
        1_000,
      ),
    ).places.find((one) => one.where === where)!;
  const lines = (place: Place) => place.stuck.map(({ words, amount }) => [words, amount]);

  // Catches: "Held back by the exchange $0.01" that comes and goes while nothing is kept back (the beta, 29 Dec 2026). What may leave is cut to six
  // decimals, so a millionth is left over, and it was given the cent that the other lines' rounding misses. The sums were right, so no test saw it.
  it('is no line while it reads as $0.00, and the cent goes to an amount that is there', () => {
    const trading = placeOf('trading', '16518.708001', '14548.554', '1970.154');
    expect(trading).toMatchObject({ value: '16518.71', mayLeave: '14548.55' });
    expect(lines(trading)).toEqual([['Behind your open positions', '1970.16']]);
    expect(lines(placeOf('trading', '16518.710001', '14548.554', '1970.156'))).toEqual([['Behind your open positions', '1970.16']]);
    const card = placeOf('spending', '100.006', '100.004');
    expect([card.value, card.mayLeave, lines(card)]).toEqual(['100.01', '100', []]);
  });
  // Catches: "Your BTC trade needs $6,135.52 more behind it" beside "Kept back $6,135.53" (#21518), because that line took the cent the others miss.
  it('is the very cent that the exchange’s own sentence names, and the lines still come to the sum', () => {
    const [worth, margin] = [dec('9966.4')!, dec('1119.38')!];
    let moved = 0;
    for (let a = 0; a < 20; a++)
      for (let b = 0; b < 20; b++) {
        const [value, behind] = [add(worth, BigInt(a) * 10n ** 15n), add(margin, BigInt(b) * 10n ** 15n)];
        const rest = sub(sub(value, dec('2711.5')!), behind);
        const says = usd(rest);
        const place = placeOf('trading', str(value), '2711.5', str(behind), `Your BTC trade needs ${says} more behind it.`);
        const [trades, kept] = place.stuck.map(({ amount }) => dec(amount)!);
        const at = `${str(value)} with ${str(behind)} behind the trade`;
        expect(usd(kept!), at).toBe(says);
        expect(add(add(dec(place.mayLeave)!, trades!), kept!), at).toBe(dec(place.value));
        expect(apartBy(str(trades!), str(behind)) <= dec('0.01')!, at).toBe(true);
        if (trades !== cents(behind)) moved++;
      }
    expect(moved).toBeGreaterThan(40);
  });
  // Catches: rent of $800 that reads $800.01, because a part of a cent beside it had nowhere else to go.
  it('never changes what was set aside for a bill by a cent', () => {
    const place = (value: Dec, leaves: Dec) => {
      const aside = [{ id: 'b', for: 'bills' as const, bill: { name: 'Rent', due: 1_000 }, coin: coin('USDC', '800') }];
      const spending = { value: { label: 'Card', coins: [coin('USDC', value)], leaves: [coin('USDC', leaves)], aside }, at: 1_000 };
      // nothing else is there, so the cent that all places share can't end up here
      const none = { coins: [], leaves: '0', stays: false, apart: [], positions: [], orders: [] };
      const seen = {
        ...seenOf(1),
        copied: false,
        wallet: [],
        protected: null,
        ideas: null,
        savings: null,
        orders: null,
        between: { value: [], at: 1_000 },
        trading: { value: none, at: 1_000 },
        spending,
      };
      return written(haveOf(seen, 1_000)).places.find((one) => one.where === 'spending')!;
    };
    for (const [value, leaves, all, may] of [
      ['950.006', '150.006', '950.01', '150'],
      ['950.009', '150.004', '950.01', '150'],
      ['950.004', '150.004', '950', '150'],
      ['800', '0', '800', '0'],
    ] as const) {
      const said = place(value, leaves);
      expect([said.value, said.mayLeave, said.stuck[0]!.amount]).toEqual([all, may, '800']);
    }
  });
  it('stays a line from a cent on, and a debt stays a debt', () => {
    expect(lines(placeOf('trading', '150.0205', '100.0052', '50.0051'))).toEqual([
      ['Behind your open positions', '50.01'],
      ['Held back by the exchange', '0.01'],
    ]);
    expect(lines(placeOf('trading', '-0.01', '0'))).toEqual([['Owed to the exchange', '-0.01']]);
  });
  it('is never a line of nothing, in any account', () => {
    const half = dec('0.005')!;
    for (const { seed, have, says } of accounts)
      says.places.forEach((place, i) => {
        const was = have.places[i]!;
        for (const { why, words, amount } of place.stuck.filter((one) => one.why === 'other')) {
          same(dec(amount) === ZERO, false, `account ${seed}: ${why} ${words}`);
          const is = dec(was.stuck.find((one) => one.words === words)!.amount)!;
          if (was.mayLeave !== '0') same(is >= half || is <= -half, true, `account ${seed}: ${words} ${str(is)} as ${amount}`);
        }
      });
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
    expect(behindOf(have, positions)).toEqual({ 'BTC-PERP': '1493.88', 'ETH-PERP': '1201.57' });
    expect(written(have).places[0]).toMatchObject({ value: '10039.02', mayLeave: '7343.57' });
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
      same(sum, above, `profits ${seed}`);
      for (const { profit, cents } of rows) {
        const [is, written] = [dec(profit)!, dec(cents)!];
        const off = sub(is, written);
        same(off < dec('0.01')! && off > -dec('0.01')!, true, `profits ${seed}: ${profit} as ${cents}`);
        same(
          is === ZERO ? written === ZERO : is > ZERO ? written >= ZERO : written <= ZERO,
          true,
          `profits ${seed}: ${profit} as ${cents}`,
        );
      }
    }
  });
});

describe('what lies in savings', () => {
  const dollars = (worth: Dec, wallet: Dec, going?: Dec) => {
    const at = 1_000;
    const seen: Seen = {
      ...seenOf(0),
      copied: false,
      trading: { missing: 'loading' },
      spending: null,
      between: { value: going ? [{ id: '1', to: 'wallet', asset: 'USDC', amount: going }] : [], at },
    };
    return written(
      haveOf(
        {
          ...seen,
          wallet: [{ chainId: 1, name: 'One', coins: { value: [coin('USDC', wallet)], at }, unread: [], gas: 'ETH' }],
          savings: { value: { worth }, at },
        },
        at,
      ),
    );
  };
  const at = (one: ReturnType<typeof written>, where: Where) => one.places.find((place) => place.where === where)?.value;
  // Catches: "$330.41 in savings" above "Savings $330.42", and a cent in the wallet that isn't there.
  it('is written to the cent below, and its cent never goes to an exact amount', () => {
    const one = dollars('330.419999', '100');
    expect([at(one, 'savings'), at(one, 'wallet')]).toEqual(['330.41', '100']);
    expect(at(dollars('331.325665', '100'), 'savings')).toBe('331.32');
    expect(at(dollars('330.42', '100'), 'savings')).toBe('330.42');
    expect(dollars('331.325665', '100').holdings.find((h) => h.where === 'savings')?.cents).toBe('331.32');
  });
  // Catches: "On its way $50.01" beside a receipt that says $50.00.
  it('never gives its cent to an exact transfer that is on its way', () => {
    for (const wallet of ['100', '0']) {
      const way = dollars('330.419999', wallet, '50').holdings.find((h) => h.onItsWay);
      expect(way?.cents ?? way?.value).toBe('50');
    }
  });
  it('leaves its cent to a place that has a part of one', () => {
    const one = dollars('331.327', '100.004');
    expect([at(one, 'savings'), at(one, 'wallet')]).toEqual(['331.32', '100.01']);
  });
});
