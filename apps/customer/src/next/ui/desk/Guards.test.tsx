// @vitest-environment happy-dom
/** What the desk says after one press set a stop on several trades. */
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Outcome } from '../../plug';
import { Guarded } from './Guards';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

const list = [
  { market: 'BTC-PERP', side: 'long' as const, stop: '47500', was: null, makes: '-1010.45' },
  { market: 'ETH-PERP', side: 'short' as const, stop: '3150', was: '3300', makes: '-303.465' },
];
type Out = Extract<Outcome, { result: 'accepted' }>;
const out = (eth: NonNullable<Out['parts']>[number]['state']): Out => ({
  result: 'accepted',
  filled: '0',
  price: null,
  orders: [],
  protected: eth === 'done',
  parts: [
    { market: 'BTC-PERP', words: 'Set the stop.', state: 'done' },
    { market: 'ETH-PERP', words: 'ETH: Not today.', state: eth },
  ],
});
const says = () => document.body.textContent ?? '';

// Catches: "2 stops set" while one trade stands without its stop, and a receipt with that news that leaves by itself.
test('counts only the stops that stand, and stays until it is read where one does not', async () => {
  const close = vi.fn();
  await act(async () => root.render(<Guarded out={out('refused')} list={list} close={close} />));
  expect(says()).toContain('1 of 2 stop losses set');
  expect(says()).toContain('ETH: Not today.');
  expect(says()).toContain('BTC long47,500 · Set');
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(close).not.toHaveBeenCalled();
  await act(async () => root.render(<Guarded key="all" out={out('done')} list={list} close={close} />));
  expect(says()).toContain('2 stop losses set');
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(close).toHaveBeenCalledOnce();
});
