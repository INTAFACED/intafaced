import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createBehind, createByBlock, LONG_AGO, NOT_YET } from './behind';

/** `at`: when it moved. Long ago, where the test doesn't say. */
const of = (asset: string, amount: string, at = 0) => ({ asset, amount: dec(amount)!, at });

describe('a wallet whose balance and list say their block', () => {
  const lies = (dollars: string, eth = '0.001') => [
    { ...of('USDC', dollars), each: dec('1')! },
    { ...of('ETH', eth), each: dec('1564')! },
  ];
  const paid = (amount: string, block: number, on = 'Base') => ({ ...of('USDC', amount), on, block });
  const came = [paid('99', 10), paid('24', 20)];
  /** The balance was read in one block, and the list tells everything until another. */
  const at = (block: number | undefined, to: number, on = 'Base') => [{ on, block, to }];
  const wallet = () => createByBlock(dec('1')!);

  // Catches: "It began with $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026).
  it('waits for the list after a send, and is right again as soon as it says so', () => {
    const behind = wallet();
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('118', '0.00094'), came, at(110, 100))).toBe('went');
    expect(behind('ann', lies('118', '0.00094'), came, at(120, 109))).toBe('went');
    expect(behind('ann', lies('118', '0.00094'), [...came, paid('-5', 108)], at(120, 111))).toBe(false);
  });
  it('doesn’t wait when a list explains it at once, nor for the network’s own fee', () => {
    const behind = wallet();
    behind('ann', lies('99'), [came[0]!], at(15, 15));
    expect(behind('ann', lies('123'), came, at(25, 22))).toBe(false);
    expect(behind('ann', lies('123', '0.00094'), came, at(35, 22))).toBe(false);
  });
  // Catches: "It began with $9,998.62" for four seconds after $1 was sent, where it was $9,997.53 (the beta, 25 Dec 2026).
  it('waits for the wallet where the list is the first to tell', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    const sent = [...came, paid('-5', 105)];
    expect(behind('ann', lies('123'), sent, at(100, 110))).toBe('coins');
    expect(behind('ann', lies('118'), sent, at(120, 110))).toBe(false);
    // the list was read longer ago than the wallet, and tells of less for once
    expect(behind('ann', lies('118'), came, at(120, 100))).toBe('went');
    expect(behind('ann', lies('118'), sent, at(120, 110))).toBe(false);
  });
  it('counts at once what no payment explains, when the list has reached the balance', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    expect(behind('ann', lies('130'), came, at(110, 100))).toBe('came');
    expect(behind('ann', lies('130'), came, at(130, 110))).toBe(false);
    // and what the list tells only now, though it was long before
    expect(behind('ann', lies('130'), [...came, paid('40', 15)], at(130, 110))).toBe(false);
  });
  it('keeps nothing of one person for another', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    expect(behind('ben', lies('7'), [], at(110, 100))).toBe(false);
    expect(behind('ann', lies('118'), came, at(110, 100))).toBe(false);
  });
  // Catches: "loading", or $5 too much, for a minute after the wallet and its list agreed, because the first look was at a list that knew of a payment
  // before the wallet did (an outside reader, 28 Dec 2026).
  it.each([
    ['out', '-5', '118'],
    ['in', '5', '128'],
  ])('goes on at once when the wallet shows a payment %s that the list told first', (way, amount, then) => {
    const behind = wallet();
    const told = [...came, paid(amount, 105)];
    expect(behind('ann', lies('123'), told, at(100, 110))).toBe('coins');
    expect(behind('ann', lies(then), told, at(120, 110))).toBe(false);
    // the next one of the same amount is another one, and the line that is there tells nothing of it
    const more = String(Number(then) + Number(amount));
    expect(behind('ann', lies(more), told, at(130, 110))).toBe(way === 'in' ? 'came' : 'went');
    expect(behind('ann', lies(more), [...told, paid(amount, 125)], at(140, 130))).toBe(false);
  });
  it('goes on only with the second of two payments that the list told first', () => {
    const behind = wallet();
    const told = [...came, paid('-5', 105), paid('-7', 108)];
    expect(behind('ann', lies('123'), told, at(100, 110))).toBe('coins');
    expect(behind('ann', lies('118'), told, at(106, 110))).toBe('coins');
    expect(behind('ann', lies('111'), told, at(108, 110))).toBe(false);
  });
  it('lets no payment of the same amount from before explain one that no list tells of yet', () => {
    const behind = wallet();
    const week = [...came, paid('-5', 30), paid('-5', 90)];
    expect(behind('ann', lies('113'), week, at(100, 95))).toBe(false);
    expect(behind('ann', lies('108'), week, at(120, 95))).toBe('went');
    expect(behind('ann', lies('108'), [...week, paid('-5', 118)], at(130, 125))).toBe(false);
  });
  it('goes on at once when the list tells of what this wallet had from the first look on', () => {
    const behind = wallet();
    expect(behind('ann', lies('118'), came, at(100, 90))).toBe(false);
    expect(behind('ann', lies('118'), [...came, paid('-5', 95)], at(110, 100))).toBe(false);
  });
  // Catches: $2 at the start and a payment missing, for more than a minute after both agreed: three payments of one amount in a minute, on a network whose
  // clock is a second behind (an outside reader, 28 Dec 2026). A block for each second: $3 came in at 53 and at 58, the page opens at 60.
  it('tells three payments of one amount apart', () => {
    const behind = wallet();
    const first = [paid('3', 53), paid('3', 58)];
    // the balance is three seconds behind, so it has only one of them
    expect(behind('ann', lies('499'), first, at(57, 59))).toBe('coins');
    expect(behind('ann', lies('502'), first, at(67, 59))).toBe(false);
    // $3 goes out at 116, and the wallet shows it first
    expect(behind('ann', lies('502'), first, at(107, 99))).toBe(false);
    expect(behind('ann', lies('499'), first, at(117, 99))).toBe('went');
    expect(behind('ann', lies('499'), [...first, paid('-3', 116)], at(117, 119))).toBe(false);
  });
  // Catches: the sums of an open page gone for twenty seconds, though the list had the payment (a walk, 28 Dec 2026): the wallet had never held that coin.
  it('knows a coin that never lay there before, whichever of the two tells of it first', () => {
    const [eth, dollars] = [{ ...of('ETH', '0.1'), each: dec('1600')! }, lies('123', '0')];
    for (const first of ['list', 'coins']) {
      const behind = wallet();
      const told = [...came, { ...of('ETH', '0.1'), on: 'Base', block: 105 }];
      expect(behind('ann', dollars, came, at(100, 100))).toBe(false);
      if (first === 'list') expect(behind('ann', dollars, told, at(100, 110))).toBe('coins');
      else expect(behind('ann', [...dollars, eth], came, at(110, 100))).toBe('came');
      expect(behind('ann', [...dollars, eth], told, at(110, 110))).toBe(false);
    }
  });
  it('counts what is on its way into it once it is told, and doesn’t take it for what lay there', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    const flies = [...lies('123'), { ...of('USDC', '7'), each: dec('1')!, flies: true }];
    // this browser sent it, and no list tells of it yet, however far the wallet's own reaches
    expect(behind('ann', flies, came, at(110, 110))).toBe('coins');
    const told = [...came, { ...of('USDC', '7'), block: NOT_YET }];
    expect(behind('ann', flies, told, at(110, 110))).toBe(false);
    // it is there by now: told by the place it left, and then by the wallet's list too
    expect(behind('ann', lies('130'), [...came, { ...of('USDC', '7'), block: LONG_AGO }], at(120, 110))).toBe(false);
    expect(behind('ann', lies('130'), [...came, paid('7', 115)], at(130, 120))).toBe(false);
  });
  it('waits with two networks until each list has reached its own balance, and believes no block of a balance that is only in part of it', () => {
    const behind = wallet();
    const both = (base: number | undefined, other: number) => [...at(base, 110), ...at(5_000, other, 'Test')];
    expect(behind('ann', lies('123'), came, both(100, 5_000))).toBe(false);
    expect(behind('ann', lies('128'), came, both(undefined, 5_000))).toBe('came');
    expect(behind('ann', lies('128'), came, both(108, 4_999))).toBe('came');
    expect(behind('ann', lies('128'), [...came, paid('5', 4_998, 'Test')], both(108, 5_000))).toBe(false);
  });
});

describe('coins in trading, whose lists only say when they were read', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1_000);
  type Asks = Parameters<ReturnType<typeof createBehind>>;
  const trading = () => {
    const behind = createBehind(dec('0.01')!);
    return (whose: string, lies: Asks[1], listed: Asks[2], readAt = 0, seenAt = Date.now()) => behind(whose, lies, listed, readAt, seenAt);
  };

  it('with the time of the lists: goes on at once when a coin lies there that the lists told first, and waits for one they don’t tell', () => {
    const behind = trading();
    const hype = (amount: string) => [{ ...of('HYPE', amount), each: dec('40')! }];
    const start = Date.now();
    const told = [of('HYPE', '3'), of('HYPE', '2', start - 1_000)];
    expect(behind('ann', hype('3'), told, start, start - 2_000)).toBe(false);
    later(2);
    expect(behind('ann', hype('5'), told, start)).toBe(false);
    later(2);
    expect(behind('ann', hype('7'), told, start)).toBe(true);
    later(10);
    expect(behind('ann', hype('7'), [...told, of('HYPE', '2', start + 3_000)], start + 13_000)).toBe(false);
  });
  // Catches: $1,080 for yesterday's $1,000 while the exchange's list was from before a reward of $80 (an outside reader, 27 Dec 2026).
  it('with the time of the lists: counts what no list tells only once they were read after it came, also on the first look', () => {
    const behind = trading();
    const reward = [{ ...of('HYPE', '2'), each: dec('40')! }];
    const start = Date.now();
    expect(behind('ann', reward, null)).toBe(true);
    // no minute is long enough while nobody reads the lists again
    for (const seconds of [0, 30, 300]) {
      later(seconds);
      expect(behind('ann', reward, [], start - 10_000)).toBe(true);
    }
    expect(behind('ann', reward, [], start)).toBe(false);
    // somebody whose coins the lists explain waits for nothing, whenever those were read
    expect(behind('ben', reward, [of('HYPE', '2')], start - 10_000)).toBe(false);
  });
  // Catches: a past that was counted too high and stays so for ten seconds more, although the list tells of the coin by now.
  it('with the time of the lists: lets a wrong past go at once when a list tells of what lay there, whatever else no list explains', () => {
    const behind = trading();
    const lay = [
      { ...of('HYPE', '2'), each: dec('40')! },
      { ...of('PURR', '100'), each: dec('0.1')! },
    ];
    const start = Date.now();
    expect(behind('ann', lay, [], start - 4_000)).toBe(false);
    later(26);
    expect(behind('ann', lay, [of('HYPE', '2')], start + 26_000)).toBe(false);
    // a coin that left while no list tells of it yet is another matter
    later(20);
    expect(behind('ann', [lay[0]!], [of('HYPE', '2'), of('PURR', '5'), of('PURR', '-5')], start + 26_000)).toBe(true);
  });
  it('with the time of the lists: goes on at once when they agree again, and believes a list that was read after the change', () => {
    const behind = trading();
    const hype = (amount: string) => [{ ...of('HYPE', amount), each: dec('40')! }];
    const start = Date.now();
    expect(behind('ann', hype('5'), [of('HYPE', '3')], start)).toBe(false);
    later(20);
    expect(behind('ann', hype('7'), [of('HYPE', '3')], start + 15_000)).toBe(true);
    // the list tells of it, and is right by its amount alone
    expect(behind('ann', hype('7'), [of('HYPE', '3'), of('HYPE', '2')], start + 15_000)).toBe(false);
    later(20);
    // nothing tells where this one came from: known only once every list was read after it
    expect(behind('ann', hype('8'), [of('HYPE', '5')], start + 39_000)).toBe(true);
    later(15);
    expect(behind('ann', hype('8'), [of('HYPE', '5')], start + 55_000)).toBe(false);
    // the list is the first to tell that it left: what lies there is read every two seconds
    later(1);
    const left = [of('HYPE', '5'), of('HYPE', '-1', Date.now())];
    expect(behind('ann', hype('8'), left, start + 55_000)).toBe(true);
    later(1);
    expect(behind('ann', hype('7'), left, start + 55_000)).toBe(false);
  });
});
