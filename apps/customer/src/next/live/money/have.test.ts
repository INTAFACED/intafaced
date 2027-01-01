import { afterEach, describe, expect, it, vi } from 'vitest';
import { add, dec, str, sumOf } from '../../../data/decimal';
import type { Place } from '../../plug/money';
import { haveOf, lacksPlace, lacksTrading, type Aside, type Coin, type Have, type Network, type Seen, type Trading } from './have';
import type { Answer } from '../store';

const NOW = Date.parse('2026-12-24T01:00:00Z');
const read = <T>(value: T, late?: true): Answer<T> => ({ value, at: NOW, ...(late ? { late } : {}) });
const failed = { missing: 'unread', why: 'No answer.' } as const;
const coin = (asset: string, amount: string, sure = true): Coin => ({ asset, amount, sure });

const trading = (more: Partial<Trading> = {}): Trading => ({
  coins: [coin('USDC', '1000.37')],
  leaves: '700.12',
  stays: false,
  apart: [],
  positions: [],
  orders: [],
  ...more,
});
const network = (name: string, coins: Network['coins'], more: Partial<Network> = {}): Network => ({
  chainId: 1,
  name,
  coins,
  unread: [],
  gas: 'ETH',
  ...more,
});
const PRICES: Record<string, string> = { USDC: '1', ETH: '3000.1', BTC: '90000' };
const seen = (more: Partial<Seen> = {}): Seen => ({
  address: '0xme',
  exchange: 'Hyperliquid',
  trading: read(trading()),
  wallet: [network('Arbitrum', read([coin('USDC', '50.5'), coin('ETH', '0.1')]))],
  spending: null,
  between: read([]),
  price: (asset) => PRICES[asset] ?? null,
  change: () => null,
  name: () => null,
  ...more,
});
const kept = (id: string, amount: string) => ({
  id,
  words: id,
  market: id,
  amount,
  free: { words: 'Close it', draft: { do: 'close', market: id, share: '1', kind: 'market' } as const },
});
const at = (have: Have, where: string) => have.places.find((one) => one.where === where)!;
const sum = (amounts: readonly (string | null)[]) => str(sumOf(amounts.map((one) => dec(one) ?? 0n)));

/** Every figure is the sum of the lines under it, to the last digit. */
function addsUp(have: Have) {
  expect(have.everything).toBe(sum(have.holdings.map((one) => one.value)));
  for (const place of have.places) {
    const lies = have.holdings.filter((one) => one.where === place.where && !one.onItsWay);
    expect(place.value).toBe(sum(lies.map((one) => one.value)));
    expect(place.value).toBe(str(add(dec(place.mayLeave)!, dec(sum(place.stuck.map((one) => one.amount)))!)));
    for (const stuck of place.stuck) if (stuck.parts) expect(stuck.amount).toBe(sum(stuck.parts.map((one) => one.amount)));
  }
}

afterEach(() => void vi.useRealTimers());

describe('everything a person has', () => {
  // Catches: a total that is another figure than the coins below it, or a headline that promises more than can leave.
  it('is the sum of the holdings, and each place is what may leave plus what stays', () => {
    const have = haveOf(
      seen({
        trading: read(
          trading({
            coins: [coin('USDC', '1000.37'), coin('BTC', '0.0123')],
            positions: [kept('BTC-PERP', '120.4'), kept('ETH-PERP', '80')],
            orders: [kept('o1', '40.1')],
          }),
        ),
        spending: read({ label: 'Partner', coins: [coin('USDC', '20')], leaves: [coin('USDC', '15')] }),
        between: read([{ id: 'w1', to: 'wallet', asset: 'USDC', amount: '9' }]),
      }),
      NOW,
    );
    addsUp(have);
    // 1000.37 + 0.0123 × 90,000 + 50.5 + 0.1 × 3,000.1 + 20 + 9
    expect(have.everything).toBe('2486.88');
    expect(at(have, 'trading')).toMatchObject({ value: '2107.37', mayLeave: '700.12' });
    expect(at(have, 'trading').stuck.map(({ why, amount }) => [why, amount])).toEqual([
      ['coins', '1107'],
      ['positions', '200.4'],
      ['orders', '40.1'],
      ['other', '59.75'],
    ]);
    expect(at(have, 'spending')).toMatchObject({ value: '20', mayLeave: '15' });
    expect(have.gaps).toEqual([]);
  });

  // Catches: "Can leave now $0.00" over $600 that lie free, and nobody says which trade or order needs them.
  it('keeps the exchange’s own reasons beside what may leave, and none for money that never leaves', () => {
    const because = [{ what: 'order', market: 'ETH-PERP', words: 'Your waiting ETH order can open a trade.' }] as const,
      of = (more: Partial<Trading>) => at(haveOf(seen({ trading: read(trading({ leaves: '0', because, ...more })) }), NOW), 'trading');
    expect(of({})).toMatchObject({ mayLeave: '0', because, stuck: [{ words: 'Held back by the exchange' }] });
    // also while nobody can say how much
    expect(of({ leaves: null })).toMatchObject({ because, stuck: [{ why: 'check' }] });
    expect(of({ stays: true }).because).toBeUndefined();
    expect(of({ because: [] }).because).toBeUndefined();
  });
  // Catches: "Partner keeps it back $50" about money that the person set aside for their own rent (red team, 31 Dec 2026).
  it('names a bill and its day, and calls only the rest kept back by the partner', () => {
    // a day of another year has its year written beside it
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 2), toFake: ['Date'] });
    const bill = (name: string, day: number, amount: string): Aside => ({
      id: `bill:${name}`,
      for: 'bills',
      bill: { name, due: Date.UTC(2027, 0, day, 12) },
      coin: coin('USDC', amount),
    });
    const card: Aside = { id: 'card-holds:USDC', for: 'card', coin: coin('USDC', '23.5') };
    const spent = (all: string, leaves: string, aside: Aside[]) => {
      const have = haveOf(
        seen({ spending: read({ label: 'Partner', coins: [coin('USDC', all)], leaves: [coin('USDC', leaves)], aside }) }),
        NOW,
      );
      addsUp(have);
      return at(have, 'spending');
    };
    const says = (place: Place) => place.stuck.map(({ words, amount }) => [words, amount]);
    const rent = spent('80', '30', [bill('Rent', 5, '50')]);
    expect(rent).toMatchObject({ mayLeave: '30', stuck: [{ why: 'bills', bill: { name: 'Rent' } }] });
    expect(says(rent)).toEqual([['Set aside for Rent, due 5 Jan', '50']]);
    const many = spent('200', '100', [bill('Phone', 9, '20'), card, bill('Rent', 5, '50')]);
    expect(says(many)).toEqual([
      ['Set aside for 2 bills', '70'],
      ['Held for card purchases', '23.5'],
      ['Partner keeps it back', '6.5'],
    ]);
    expect(many.stuck[0]).toMatchObject({ bill: { name: 'Rent' }, parts: [{ words: 'Rent, due 5 Jan' }, { words: 'Phone, due 9 Jan' }] });
    // one answer is newer than the other: never more than what is kept back
    expect(says(spent('80', '50', [bill('Rent', 5, '50')]))).toEqual([['Set aside for Rent, due 5 Jan', '30']]);
    expect(says(spent('80', '80', [bill('Rent', 5, '50')]))).toEqual([]);
    expect(says(spent('80', '30', [{ id: 'bill:x', for: 'bills', coin: coin('USDC', '50') }]))).toEqual([['Set aside for a bill', '50']]);
  });

  // Catches: $852,155.20 over a copy of an account that has $844,395.20 at the exchange, because the person's own wallet was in the sum.
  it('is a copied account alone, to the cent, with what they have themselves beside it', () => {
    const all: Partial<Seen> = {
      trading: read(trading({ coins: [coin('USDC', '844000.19'), coin('BTC', '0.0044')] })),
      spending: read({ label: 'Partner', coins: [coin('USDC', '20')], leaves: [coin('USDC', '15')] }),
      between: read([{ id: 'd1', to: 'trading', asset: 'USDC', amount: '9' }]),
    };
    const have = haveOf(seen({ ...all, copied: true }), NOW);
    expect(have.everything).toBe('844396.19');
    expect(have.everything).toBe(at(have, 'trading').value);
    expect(have.holdings.filter((one) => !one.aside).map(({ asset, value }) => [asset, value])).toEqual([
      ['USDC', '844000.19'],
      ['BTC', '396'],
    ]);
    // it is all still there, with what it is worth
    expect(have.holdings.filter((one) => one.aside).map(({ where, value }) => [where, value])).toEqual([
      ['wallet', '50.5'],
      ['wallet', '300.01'],
      ['spending', '20'],
      ['trading', '9'],
    ]);
    expect(at(have, 'wallet')).toMatchObject({ value: '350.51', aside: true });
    // and once the copy is cleared it counts as before
    const own = haveOf(seen(all), NOW);
    addsUp(own);
    expect(own.everything).toBe('844775.7');
    expect([...own.holdings, ...own.places].some((one) => one.aside)).toBe(false);
  });

  // Catches: a copy without a total, or with "your wallet couldn't be read" under it, because a network beside it is silent.
  it('is whole for a copy whatever is silent beside it, and unknown while its own account is', () => {
    const silent = { wallet: [network('Base', failed)], between: failed, copied: true };
    const have = haveOf(seen(silent), NOW);
    expect(have.everything).toBe('1000.37');
    expect(have.gaps.map((one) => [one.words, one.aside])).toEqual([
      ['Your wallet on Base couldn’t be read', true],
      ['Pending transfers between your accounts couldn’t be read', true],
    ]);
    // never the person's own wallet under the name of the copy
    expect(haveOf(seen({ trading: failed, copied: true }), NOW).everything).toBeNull();
  });

  // Catches: "can leave now" that counts money of a place nothing leads out of, while the form beside it refuses to move it.
  it('counts nothing of Spending as able to leave while no way leads out of it', () => {
    for (const leaves of [[coin('USDC', '15')], null]) {
      const have = haveOf(seen({ spending: read({ label: 'Partner', coins: [coin('USDC', '20')], leaves, stays: true }) }), NOW);
      addsUp(have);
      expect(at(have, 'spending')).toMatchObject({ value: '20', mayLeave: '0', stuck: [{ why: 'other', amount: '20' }] });
      expect(have.gaps).toEqual([]);
    }
  });

  // Catches: a wallet that didn't answer shown as an empty one, or taking the rest of the money off the screen.
  it('names what couldn’t be read and still counts the rest', () => {
    const have = haveOf(
      seen({ wallet: [network('Arbitrum', read([coin('ETH', '1')]), { unread: ['USDC'] }), network('Base', failed)], between: failed }),
      NOW,
    );
    addsUp(have);
    expect(have.everything).toBe('4000.47');
    expect(have.gaps.map((one) => one.words)).toEqual([
      'USDC on Arbitrum couldn’t be read',
      'Your wallet on Base couldn’t be read',
      'Pending transfers between your accounts couldn’t be read',
    ]);
    const blind = haveOf(seen({ trading: failed, wallet: [network('Base', failed)] }), NOW);
    expect(blind.everything).toBeNull();
    expect(blind.places.map((one) => one.read)).toEqual(['unknown', 'unknown']);
    // the exchange alone is silent: the wallet still counts, and the total says what is left out
    const half = haveOf(seen({ trading: failed }), NOW);
    expect(half.everything).toBe('350.51');
    expect(half.gaps.map((one) => one.id)).toEqual(['trading']);
    // and with an empty wallet beside it nobody knows the total: "$0.00" would say that the money is gone
    expect(haveOf(seen({ trading: failed, wallet: [network('Arbitrum', read([]))] }), NOW).everything).toBeNull();
    expect(haveOf(seen({ trading: read(trading({ coins: [] })), wallet: [network('Arbitrum', read([]))] }), NOW).everything).toBe('0');
  });

  // Catches: "Your wallet on Base Sepolia couldn’t be read" over play money, and the same said once for each test network.
  // Catches: "one coin and dollars" and shares of 99.9% beside the last whole sum, worked out from a wallet alone while trading didn't answer
  // (25 Dec 2026).
  it('says that its list lacks trading, unless what trading said before still stands in it', () => {
    const silent = haveOf(seen({ trading: failed }), NOW);
    expect(silent.holdings.some((one) => one.where === 'trading')).toBe(false);
    expect(lacksTrading(silent)).toBe(true);
    expect(lacksTrading({ ...silent, stands: { since: NOW, everything: '1', without: ['trading'] } })).toBe(false);
    expect(lacksTrading(haveOf(seen(), NOW))).toBe(false);
    // a network that nobody can read never holds the whole list back
    expect(lacksTrading(haveOf(seen({ wallet: [network('Arbitrum', failed)] }), NOW))).toBe(false);
  });

  // Catches: "Everything you have $9,924.78" on the next page, after the wallet's $40.60 couldn't be read once on the page before.
  it('says that a place is missing from its sum, which is then no sum to keep for the next visit', () => {
    expect(lacksPlace(haveOf(seen(), NOW))).toBe(false);
    for (const one of [{ trading: failed }, { wallet: [network('Arbitrum', failed)] }, { spending: failed }, { between: failed }])
      expect(lacksPlace(haveOf(seen(one), NOW))).toBe(true);
    expect(lacksPlace(haveOf(seen({ copied: true, wallet: [network('Arbitrum', failed)] }), NOW))).toBe(false);
  });

  it('names no test network over play money', () => {
    const wallet = [network('Base Sepolia', failed, { play: true }), network('Other Sepolia', failed, { play: true })];
    expect(haveOf(seen({ wallet }), NOW).gaps.map((one) => one.words)).toEqual(['Your wallet couldn’t be read']);
    const some = [network('Base Sepolia', read([]), { play: true, unread: ['USDC'] })];
    expect(haveOf(seen({ wallet: some }), NOW).gaps.map((one) => one.words)).toEqual(['USDC in your wallet couldn’t be read']);
  });

  // Catches: "$0.00" and "Nothing lies here yet" for a wallet with 300 dollars, because its network answered and the nine coins on it didn't.
  it('knows no empty wallet while a coin or a network of it isn’t read', () => {
    const of = (...wallet: Network[]) => at(haveOf(seen({ wallet }), NOW), 'wallet').read;
    const nine = ['USDC', 'ETH', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
    expect(of(network('Base', read([]), { unread: nine }))).toBe('unknown');
    expect(of(network('Base', read([])), network('Arbitrum', failed))).toBe('unknown');
    expect(of(network('Base', read([])))).toBe('known');
    expect(at(haveOf(seen({ wallet: [network('Base', read([])), network('Arbitrum', failed)] }), NOW), 'wallet').on).toEqual([
      'Base',
      'Arbitrum',
    ]);
    // what was read of it stands, and the line under the total names the rest
    expect(of(network('Base', read([coin('USDC', '5')]), { unread: ['ETH'] }))).toBe('known');
    const alone = haveOf(
      seen({ trading: read(trading({ coins: [], leaves: '0' })), wallet: [network('Base', read([]), { unread: nine })] }),
      NOW,
    );
    expect(alone.everything).toBeNull();
  });

  // Catches: one network that doesn't answer for five coins filling the line under the sum with five sentences, right across the next panel.
  it('names many unread coins of one network as one gap', () => {
    const have = haveOf(seen({ wallet: [network('Base', read([]), { unread: ['A', 'B', 'C'] })] }), NOW);
    expect(have.gaps.map((one) => one.words)).toEqual(['3 coins on Base couldn’t be read']);
  });

  // Catches: a worthless coin that somebody named USDC counted as dollars, in the total or as "Dollars in your wallet $25.00" in a form, or a coin
  // without a price counted as zero.
  it('gives no price to a coin that only has the name, nor to one nobody trades', () => {
    const coins = [coin('USDC', '5'), coin('USDC', '1000000', false), coin('ODD', '3'), coin('ETH', '0.01')];
    const have = haveOf(seen({ wallet: [network('Base', read(coins))] }), NOW);
    addsUp(have);
    expect(at(have, 'wallet').value).toBe('35.001');
    expect(have.holdings.filter((one) => one.where === 'wallet').map(({ asset, amount, value }) => [asset, amount, value])).toEqual([
      ['USDC', '5', '5'],
      ['Other USDC', '1000000', null],
      ['ODD', '3', null],
      ['ETH', '0.01', '30.001'],
    ]);
    expect(have.gaps.map((one) => one.words)).toEqual([
      'The 1000000 USDC in your wallet is a different token with the same name and doesn’t count as dollars',
      '3 ODD has no price',
    ]);
  });

  // Catches: "all of it may leave" while the exchange didn't say, on play money, or where nothing pays for the move.
  it('promises only what can really leave', () => {
    const unsaid = haveOf(seen({ trading: read(trading({ leaves: null })) }), NOW);
    addsUp(unsaid);
    expect(at(unsaid, 'trading')).toMatchObject({ mayLeave: '0', stuck: [{ why: 'check', amount: '1000.37' }] });
    expect(unsaid.gaps.map((one) => one.id)).toEqual(['leaves-trading']);
    const play = haveOf(seen({ trading: read(trading({ stays: true, leaves: null })) }), NOW);
    expect(at(play, 'trading')).toMatchObject({
      mayLeave: '0',
      stuck: [{ why: 'other', words: 'Not real money. Can’t be withdrawn' }],
    });
    expect(play.gaps).toEqual([]);
    const dry = haveOf(seen({ wallet: [network('Base', read([coin('USDC', '12')]))] }), NOW);
    addsUp(dry);
    expect(at(dry, 'wallet')).toMatchObject({ value: '12', mayLeave: '0' });
    expect(at(dry, 'wallet').stuck[0]?.parts?.[0]?.words).toBe('Needs ETH on Base for the network fee');
    // Our service moves these dollars for this wallet and pays the network. Nothing else there goes without its coin.
    const ours = { ...coin('USDC', '12'), token: '0xours' };
    const moved = (coins: Coin[]) => at(haveOf(seen({ wallet: [{ ...network('Base', read(coins)), byUs: '0xours' }] }), NOW), 'wallet');
    expect(moved([ours])).toMatchObject({ value: '12', mayLeave: '12' });
    expect(moved([ours, { ...coin('USDC', '3'), token: '0xother' }])).toMatchObject({ value: '15', mayLeave: '12' });
    // and it says what of it is dollars, and where: those can be paid by name without that coin (#20463)
    const coins = [coin('USDC', '12'), coin('USDC', '900', false), coin('BTC', '0.01')];
    const mixed = haveOf(seen({ wallet: [network('Base', read(coins), { chainId: 8453 })] }), NOW);
    addsUp(mixed);
    expect(at(mixed, 'wallet')).toMatchObject({ value: '912', mayLeave: '0' });
    expect(at(mixed, 'wallet').stuck[0]?.parts?.[0]).toMatchObject({
      amount: '912',
      lacks: { coin: 'ETH', network: 'Base', chainId: 8453, dollars: '12' },
    });
  });

  // Catches: an account that lost more than it holds promising a withdrawal, or its lines no longer adding up.
  it('adds up when the account owes', () => {
    const have = haveOf(
      seen({ trading: read(trading({ coins: [coin('USDC', '-12.5')], leaves: '0', positions: [kept('BTC-PERP', '40')] })) }),
      NOW,
    );
    addsUp(have);
    expect(at(have, 'trading').value).toBe('-12.5');
    expect(at(have, 'trading').mayLeave).toBe('0');
  });
});
