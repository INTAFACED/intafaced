import { afterEach, expect, it, vi } from 'vitest';
import { createOnce, type Way, type Lying } from './once';

afterEach(() => void vi.useRealTimers());

const send = {
  id: 'one',
  from: 'wallet',
  to: 'trading',
  asset: 'USDC',
  amount: '36',
  takes: '36',
  debit: { id: 'wallet-1', block: 100 },
} as const;
function readings() {
  vi.useFakeTimers({ now: 1800000000000 });
  const once = createOnce();
  return (block: number, balance: string, ways: Way[], amount = '9938') => {
    const places: Lying[] = [
      { id: 'wallet-1', where: 'wallet', coins: [{ asset: 'USDC', amount: balance }], block },
      { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount }], worth: amount },
    ];
    return once('first', places, { value: ways, at: Date.now() });
  };
}

// Catches: a slow wallet still showing a deposit and the same dollars appearing again in transit.
it('counts a transfer in transit only after the wallet has read its block', () => {
  const step = readings();
  step(98, '60', []);
  expect(step(98, '60', [send])).toMatchObject({ value: [] });
  vi.advanceTimersByTime(20000);
  expect(step(99, '60', [send])).toMatchObject({ value: [] });
  expect(step(100, '24', [send])).toMatchObject({ value: [{ id: 'one', amount: '36' }] });
  expect(step(101, '24', [send], '9974')).toMatchObject({ value: [], flying: [] });
});

it('keeps the last consistent total if trading has credited a deposit before the wallet has caught up', () => {
  const step = readings();
  step(98, '60', []);
  step(99, '60', [send]);
  const credited: Way = { ...send, debit: undefined, there: true };
  expect(step(99, '60', [credited], '9974').apart).toBe(true);
  vi.advanceTimersByTime(15000);
  expect(step(99, '60', [credited], '9974').apart).toBe(true);
  const current = step(101, '24', [credited], '9974');
  expect(current.apart).toBeUndefined();
  expect(current).toMatchObject({ value: [], flying: [] });
});
