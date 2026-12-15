// @vitest-environment happy-dom
// The desk's Positions lists the paper option positions held, marked Paper, with their P&L from the contract's quote.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaperOptionPosition } from '../rooms/api';
import { PaperOptionPositions } from './PaperOptionPositions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = vi.hoisted(() => ({ value: null as unknown, retry: vi.fn() }));
vi.mock('../options/data', () => ({ usePaperOptionPositions: () => read.value }));

const ready = <T,>(data: T) => ({ status: 'ready' as const, asOf: 1_797_000_000_000, data });
const HELD: PaperOptionPosition = {
  marketId: 'm-1',
  symbol: 'TEST-BTC-25DEC26-60000-C',
  underlying: 'BTC',
  type: 'call',
  strike: '60000',
  expiry: '2026-12-25T08:00:00.000Z',
  side: 'long',
  qty: '2',
  contractSize: '0.1',
  avgPrice: '1890',
  cost: '378',
  realized: '0',
  mark: '1830',
  unrealized: '-12',
  settledAt: null,
  settleMark: null,
  paper: true,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const draw = () => act(() => root.render(<PaperOptionPositions />));
const list = () => host.querySelector('[data-testid="perps-paper-option-positions"]');

describe('paper option positions under the desk’s positions', () => {
  // Catches: a held paper option missing from the desk's Positions, or its figures losing their label (#14550); no other unit test draws this list.
  it('a held call shows marked Paper, with its size, average, mark, cost and P&L, each saying DEMO', () => {
    read.value = ready([HELD]);
    draw();
    const cells = [...list()!.querySelectorAll('tbody tr td, tbody tr th')].map((cell) => cell.textContent);
    expect(cells).toEqual(['BTC 25 Dec 60,000 Call Paper', '2 DEMO', '1,890 DEMO', '1,830 DEMO', '378 DEMO', '−12 DEMO']);
    expect(list()!.textContent).toContain('never touch your real balance');
  });

  it('nothing shows with none held: none at all, only settled ones, or the paper balance unset', () => {
    read.value = ready([]);
    draw();
    expect(list()).toBeNull();
    read.value = ready([{ ...HELD, settledAt: '2026-12-25T08:01:00.000Z', settleMark: '61000' }]);
    draw();
    expect(list()).toBeNull();
    read.value = { status: 'refused', code: 'trade.paper_options_balance_unset' };
    draw();
    expect(host.textContent).toBe('');
  });

  it('a read that fails says so and tries again', () => {
    read.value = { status: 'error', retry: read.retry };
    draw();
    expect(host.textContent).toContain('Could not read your paper option positions');
    act(() => [...host.querySelectorAll('button')].find((b) => /try again/i.test(b.textContent ?? ''))?.click());
    expect(read.retry).toHaveBeenCalled();
  });
});
