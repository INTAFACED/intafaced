// @vitest-environment happy-dom
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Hold } from '../../plug';
import { OVERDUE_MS, useOverdue } from './overdue';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

// Catches: "Don't send it again" a second after a press that went well, or the same words staying away when an answer does (seen on the beta).
test('an order is overdue only once its answer stays away, also after a reload', () => {
  const box = document.createElement('div'),
    root = createRoot(box);
  const Late = ({ holds }: { holds: readonly Hold[] | null }) => useOverdue(holds).map(({ market }) => market);
  const draw = (...holds: Hold[]) => act(() => root.render(<Late holds={holds} />));
  const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const hold = (market: string, since: number): Hold => ({ market, since, words: '' });

  act(() => root.render(<Late holds={null} />));
  pass(60_000);
  const eth = hold('ETH', Date.now()),
    btc = hold('BTC', Date.now() + 1_000);
  draw(eth, btc);
  expect(box.textContent).toBe('');
  pass(OVERDUE_MS - 1);
  expect(box.textContent).toBe('');
  pass(1);
  expect(box.textContent).toBe('ETH');
  pass(1_000);
  expect(box.textContent).toBe('ETHBTC');
  draw(btc, hold('SOL', Date.now() - 60_000));
  pass(0);
  expect(box.textContent).toBe('BTCSOL');
  act(() => root.unmount());
});
