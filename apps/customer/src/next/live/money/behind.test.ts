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
});
