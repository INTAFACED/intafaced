import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createBehind } from './behind';

/** `at`: when it moved. Long ago, where the test doesn't say. */
const of = (asset: string, amount: string, at = 0) => ({ asset, amount: dec(amount)!, at });
const lies = (dollars: string, eth = '0.001') => [
  { ...of('USDC', dollars), each: dec('1')! },
  { ...of('ETH', eth), each: dec('1564')! },
];
const came = [of('USDC', '99'), of('USDC', '24')];

describe('a wallet that is read more often than the list of what moved in it', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1_000);

  // Catches: "Opening balance $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026).
  it('waits for the list after a send, and is right again as soon as it says so', () => {
    const behind = createBehind(dec('1')!);
    expect(behind('ann', lies('123'), came)).toBe(false);
    later(10);
    expect(behind('ann', lies('118', '0.00094'), came)).toBe(true);
    later(10);
    expect(behind('ann', lies('118', '0.00094'), came)).toBe(true);
    expect(behind('ann', lies('118', '0.00094'), [...came, of('USDC', '-5')])).toBe(false);
  });
  it('doesn’t wait when a list explains it at once, nor for the network’s own fee', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('99'), [came[0]!]);
    expect(behind('ann', lies('123'), came)).toBe(false);
    expect(behind('ann', lies('123', '0.00094'), came)).toBe(false);
  });
  // Catches: "Opening balance $9,998.62" for four seconds after $1 was sent, where it was $9,997.53 (the beta, 25 Dec 2026).
  it('waits for the wallet where the list is the first to tell', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    later(6);
    const sent = [...came, of('USDC', '-5', Date.now() - 2_000)];
    expect(behind('ann', lies('123'), sent)).toBe(true);
    later(8);
    expect(behind('ann', lies('118'), sent)).toBe(false);
    // the list was read longer ago than the wallet, and tells of less for once
    expect(behind('ann', lies('118'), came)).toBe(true);
    expect(behind('ann', lies('118'), sent)).toBe(false);
  });
  // One of the two is wrong then, and nobody can say which, so what lay there before isn't known.
  it('knows nothing of the time before a payment that a list tells and the wallet never shows', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    later(6);
    const older = [...came, of('USDC', '40', Date.now() - 2_000)];
    const began = Date.now();
    expect(behind('ann', lies('123'), older)).toBe(true);
    later(61);
    expect(behind('ann', lies('123'), older)).toBe(began);
    later(1);
    expect(behind('ann', lies('123'), older)).toBe(began);
    // it does show it after all
    expect(behind('ann', lies('163'), older)).toBe(false);
  });
  // Catches: "Opening balance $6,865.30" for $6,864.24 as long as the wallet couldn't be read after a payment (the beta, 29 Dec 2026, #20050).
  it('waits for a wallet that can’t be read as long as that takes, and still believes news of the past', () => {
    const behind = createBehind(dec('1')!);
    const readAt = Date.now();
    behind('ann', lies('123'), came, undefined, readAt);
    later(6);
    const sent = [...came, of('USDC', '-5', Date.now() - 2_000)];
    for (const seconds of [0, 61, 400]) {
      later(seconds);
      expect(behind('ann', lies('123'), sent, undefined, readAt, true)).toBe(true);
    }
    expect(behind('ann', lies('118'), sent)).toBe(false);
    // a page that first counts in the silence has nothing to compare with, and the time of the payment says enough
    expect(behind('ben', lies('123'), sent, undefined, readAt, true)).toBe(true);
    expect(behind('ben', lies('118'), sent)).toBe(false);

    const other = createBehind(dec('1')!);
    other('ann', lies('123'), came, undefined, readAt);
    const older = [...came, of('USDC', '40', readAt - 86_400_000)];
    // it moved before the wallet was read, so it is in what lies there, and there is nothing to wait for
    expect(other('ann', lies('123'), older, undefined, readAt, true)).toBe(false);
  });
  // Catches: a beginning that is $5 too high until the wallet is read again, because one more network answered just after a list told of a payment first.
  it('waits for the wallet also when one more network answers meanwhile, and for each network’s own answer', () => {
    const behind = createBehind(dec('1')!);
    behind('ann\ndark', lies('123'), came, undefined, Date.now());
    later(10);
    const sent = [...came, { ...of('USDC', '-5', Date.now() - 1_000), on: 'Base' }];
    const [base, other] = [new Map([['Base', Date.now() - 10_000]]), Date.now()];
    expect(behind('ann\n', lies('123'), sent, undefined, Date.now() - 10_000, false, base)).toBe(true);
    // somebody else who comes then has nothing to compare with
    expect(createBehind(dec('1')!)('ann\n', lies('123'), sent, undefined, other - 10_000, false, base)).toBe(false);
    later(10);
    // the other one last answered long ago, and this one just now
    expect(behind('ann\n', lies('118'), sent, undefined, other - 10_000, true, new Map([['Base', Date.now()]]))).toBe(false);
  });
  // Catches: "It was $10,685.13" for $10,745.63 on a page whose services were silent: $60.50 was on its way into the wallet, and nobody could say so.
  it('waits as long as what is on its way can’t be read', () => {
    const behind = createBehind(dec('1')!);
    const sent = [...came, of('USDC', '60.5', Date.now() - 20_000)];
    behind('ann', lies('183.5'), sent);
    for (const seconds of [10, 61, 400]) {
      later(seconds);
      expect(behind('ann', lies('123'), sent, undefined, Date.now(), true)).toBe(true);
    }
    expect(behind('ann', lies('183.5'), sent)).toBe(false);
  });
  it('waits a minute at most, and for nobody else', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    expect(behind('ann', lies('118'), came)).toBe(true);
    expect(behind('ben', lies('7'), [])).toBe(false);
    behind('ann', lies('123'), came);
    expect(behind('ann', lies('118'), came)).toBe(true);
    const began = Date.now();
    later(61);
    expect(behind('ann', lies('118'), came)).toBe(began);
    later(10);
    expect(behind('ann', lies('118'), came)).toBe(began);
    expect(behind('ben', lies('7'), [])).toBe(false);
  });
  // Catches: $8 that came at night and that the list lacked, counted as if it had always lain there (#19776): the day began with $1,156.50 for $1,148.50.
  it('puts nothing down to an earlier moment than the last one that no list explains, and knows all of it once the list is whole', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    later(1_800);
    const five = of('USDC', '5', Date.now());
    expect(behind('ann', lies('128'), came)).toBe(true);
    later(7_200);
    const [second, eight] = [Date.now(), of('USDC', '8', Date.now())];
    expect(behind('ann', lies('136'), came)).toBe(second);
    later(61);
    expect(behind('ann', lies('136'), came)).toBe(second);
    later(61);
    expect(behind('ann', lies('136'), [...came, five])).toBe(second);
    // one more network answers, and nobody can compare any more: it isn't known again
    expect(behind('ann\nmore', lies('136'), [...came, five])).toBe(second);
    expect(behind('ben', lies('136'), [...came, five])).toBe(false);

    const whole = createBehind(dec('1')!);
    whole('ann', lies('123'), came);
    later(10);
    const began = Date.now();
    whole('ann', lies('136'), came);
    later(61);
    expect(whole('ann', lies('136'), [...came, five])).toBe(began);
    later(61);
    expect(whole('ann', lies('136'), [...came, five, eight])).toBe(false);
  });
  it('doesn’t take two moves that no list shows for a list that is whole again, and says nothing of a coin without a price', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    later(10);
    const began = Date.now();
    behind('ann', lies('131'), came);
    later(61);
    expect(behind('ann', lies('131'), came)).toBe(began);
    const back = Date.now();
    expect(behind('ann', lies('123'), came)).toBe(true);
    later(61);
    expect(behind('ann', lies('123'), came)).toBe(back);

    const other = createBehind(dec('1')!);
    other('ann', lies('123'), came);
    later(10);
    const gift = [...came, of('SPAM', '1000', Date.now())];
    expect(other('ann', lies('123'), gift)).toBe(true);
    later(61);
    expect(other('ann', lies('123'), gift)).toBe(false);
  });
  // Catches: "loading", or $5 too much, for a minute after the wallet and its list agreed, because the first look was at a list that knew of a payment
  // before the wallet did (an outside reader, 28 Dec 2026).
  it.each([
    ['out', '-5', '118'],
    ['in', '5', '128'],
  ])('goes on at once when the wallet shows a payment %s that the list told first', (_, amount, then) => {
    const behind = createBehind(dec('1')!);
    const told = [...came, of('USDC', amount, Date.now() - 1_000)];
    expect(behind('ann', lies('123'), told, undefined, Date.now() - 5_000)).toBe(false);
    later(5);
    expect(behind('ann', lies(then), told)).toBe(false);
    // the next one of the same amount is another one, and the line that is there tells nothing of it
    later(10);
    const more = String(Number(then) + Number(amount));
    expect(behind('ann', lies(more), told)).toBe(true);
    later(10);
    expect(behind('ann', lies(more), [...told, of('USDC', amount, Date.now() - 12_000)])).toBe(false);
  });
  it('goes on only with the second of two payments that the list told first', () => {
    const behind = createBehind(dec('1')!);
    const told = [...came, of('USDC', '-5', Date.now() - 2_000), of('USDC', '-7', Date.now() - 1_000)];
    expect(behind('ann', lies('123'), told, undefined, Date.now() - 5_000)).toBe(false);
    later(5);
    expect(behind('ann', lies('118'), told)).toBe(true);
    later(10);
    expect(behind('ann', lies('111'), told)).toBe(false);
  });
  it('lets no payment of the same amount from before explain one that no list tells of yet', () => {
    const behind = createBehind(dec('1')!);
    const week = [...came, of('USDC', '-5', Date.now() - 7 * 86_400_000), of('USDC', '-5', Date.now() - 20_000)];
    expect(behind('ann', lies('113'), week)).toBe(false);
    later(10);
    expect(behind('ann', lies('108'), week)).toBe(true);
    later(20);
    expect(behind('ann', lies('108'), [...week, of('USDC', '-5', Date.now() - 22_000)])).toBe(false);
  });
  it('goes on at once when the list tells of what this wallet had from the first look on', () => {
    const behind = createBehind(dec('1')!);
    expect(behind('ann', lies('118'), came)).toBe(false);
    later(8);
    expect(behind('ann', lies('118'), [...came, of('USDC', '-5', Date.now() - 12_000)])).toBe(false);
  });
  it('with the time of the lists: goes on at once when a coin lies there that the lists told first, and waits for one they don’t tell', () => {
    const behind = createBehind(dec('0.01')!);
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
    const behind = createBehind(dec('0.01')!);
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
    const behind = createBehind(dec('0.01')!);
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
    const behind = createBehind(dec('0.01')!);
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
