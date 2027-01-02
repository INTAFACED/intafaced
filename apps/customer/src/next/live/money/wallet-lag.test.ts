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

/** A page opened right after this browser sent 36 to trading, on a network that makes no block: each answer of the wallet is of the same old one. */
const quiet = {
  id: 'sent',
  from: 'wallet',
  to: 'trading',
  asset: 'USDC',
  amount: '36',
  takes: '36',
  unsaid: true,
  departs: { whole: { 'wallet-1': 144 } },
} as const;
const lying = (at: number, block: number, wallet: string, trading = '9938'): Lying[] => [
  { id: 'wallet-1', where: 'wallet', coins: [{ asset: 'USDC', amount: wallet }], block, at },
  { id: 'trading', where: 'trading', coins: [{ asset: 'USDC', amount: trading }], worth: trading, at: Date.now() },
];

// Catches: "Checking your account…" for over 20 seconds on a page opened while a transfer waited for a block (project-state#6190): the wallet's time is that
// of its block, and no answer of a quiet network is ever later than the transfer. Wallet and list were both read up to the same block, so they can tell.
it('knows at once that the wallet still has what no block has taken out of it', () => {
  vi.useFakeTimers({ now: 1800000000000 });
  const once = createOnce();
  const began = Date.now();
  const sent: Way = { ...quiet, leftAt: began - 6_000 };
  const old = began - 35_000;
  expect(once('ann', lying(old, 144, '60'), { value: [sent], at: began })).toMatchObject({ value: [], flying: ['sent'] });
  expect(once('ann', lying(old, 144, '60'), { value: [sent], at: began }).apart).toBeUndefined();
  // however long the network stays quiet: it lies in the wallet, and isn't counted beside it
  for (let s = 0; s < 60; s += 1) {
    vi.advanceTimersByTime(1_000);
    const now = once('ann', lying(old, 144, '60'), { value: [sent], at: Date.now() });
    expect([now.apart, 'value' in now && now.value]).toEqual([undefined, []]);
  }
  // its block comes: on its way, and then there
  const gone: Way = { ...sent, debit: { id: 'wallet-1', block: 145 }, departs: { whole: { 'wallet-1': 145 } } };
  expect(once('ann', lying(Date.now(), 145, '24'), { value: [gone], at: Date.now() })).toMatchObject({ value: [{ id: 'sent' }] });
  const there = once('ann', lying(Date.now(), 146, '24', '9974'), { value: [gone], at: Date.now() });
  expect(there).toMatchObject({ value: [], flying: [] });
});

// Catches: the same dollars in both, where trading was read after the block came and the wallet before.
it('still says no sum where trading has it and the wallet was read before, and has the wallet asked again', () => {
  vi.useFakeTimers({ now: 1800000000000 });
  const once = createOnce();
  const sent: Way = { ...quiet, leftAt: Date.now() - 6_000 };
  const old = Date.now() - 35_000;
  once('ann', lying(old, 144, '60'), { value: [sent], at: Date.now() });
  vi.advanceTimersByTime(2_000);
  expect(once('ann', lying(old, 144, '60', '9974'), { value: [sent], at: Date.now() })).toMatchObject({ apart: true, asks: true });
  const credited: Way = { ...send, id: 'sent', debit: { id: 'wallet-1', block: 145 }, there: true };
  expect(once('ann', lying(old, 144, '60', '9974'), { value: [credited], at: Date.now() })).toMatchObject({ apart: true, asks: true });
  const now = once('ann', lying(Date.now(), 145, '24', '9974'), { value: [credited], at: Date.now() });
  expect([now.apart, 'value' in now && now.value]).toEqual([undefined, []]);
});
