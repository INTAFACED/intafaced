import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createBehind } from './behind';

const of = (asset: string, amount: string) => ({ asset, amount: dec(amount)! });
const lies = (dollars: string, eth = '0.001') => [
  { ...of('USDC', dollars), each: dec('1')! },
  { ...of('ETH', eth), each: dec('1564')! },
];
const came = [of('USDC', '99'), of('USDC', '24')];

describe('a wallet that is read more often than the list of what moved in it', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1_000);

  // Catches: "It began with $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026).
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
  // Catches: "It began with $9,998.62" for four seconds after $1 was sent, where it was $9,997.53 (the beta, 25 Dec 2026).
  it('waits for the wallet where the list is the first to tell', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    const sent = [...came, of('USDC', '-5')];
    expect(behind('ann', lies('123'), sent)).toBe(true);
    later(8);
    expect(behind('ann', lies('118'), sent)).toBe(false);
    // the list was read longer ago than the wallet, and tells of less for once
    expect(behind('ann', lies('118'), came)).toBe(true);
    expect(behind('ann', lies('118'), sent)).toBe(false);
  });
  it('believes after a minute what a list only now tells of the past', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    const older = [...came, of('USDC', '40')];
    expect(behind('ann', lies('123'), older)).toBe(true);
    later(61);
    expect(behind('ann', lies('123'), older)).toBe(false);
    later(1);
    expect(behind('ann', lies('123'), older)).toBe(false);
  });
  it('waits a minute at most, and for nobody else', () => {
    const behind = createBehind(dec('1')!);
    behind('ann', lies('123'), came);
    expect(behind('ann', lies('118'), came)).toBe(true);
    expect(behind('ben', lies('7'), [])).toBe(false);
    behind('ann', lies('123'), came);
    expect(behind('ann', lies('118'), came)).toBe(true);
    later(61);
    expect(behind('ann', lies('118'), came)).toBe(false);
    later(10);
    expect(behind('ann', lies('118'), came)).toBe(false);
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
    expect(behind('ann', hype('8'), [of('HYPE', '4')], start + 55_000)).toBe(true);
    later(2);
    expect(behind('ann', hype('7'), [of('HYPE', '4')], start + 55_000)).toBe(false);
  });
});
