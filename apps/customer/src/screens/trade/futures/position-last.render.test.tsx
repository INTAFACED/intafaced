// @vitest-environment happy-dom
// J-derivatives S29, issue 14398: the positions table's Last shows the market's last trade when the desk has it. A
// perpetual's ticker carries no last trade; the desk's tape (what its chart shows) does. Every figure is TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PositionLast } from './position-last';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reads = vi.hoisted(() => ({ tickers: { status: 'loading' } as unknown, tape: [] as Array<{ price: string }> | null }));
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => reads.tickers,
}));
vi.mock('../../../features/trade/venue/live-reads', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/live-reads')>()),
  useVenueTape: () => ({ data: reads.tape ? { asOf: '2026-12-07T00:00:00Z', value: reads.tape } : null, failure: null, reload: vi.fn() }),
}));

const ticker = (last: string | null) => ({
  status: 'ready',
  data: { asOf: '2026-12-07T00:00:00Z', value: { 'BTC-PERP': { symbol: 'BTC-PERP', last, mark: '60005' } } },
});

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
const lastShown = () => {
  act(() => root.render(<PositionLast symbol="BTC-PERP" tick="1" />));
  return host.textContent;
};

describe('the positions table’s Last', () => {
  it('shows the tape’s newest trade when the perpetual’s ticker has no last trade (issue 14398)', () => {
    reads.tickers = ticker(null);
    reads.tape = [{ price: '60010' }, { price: '59990' }];
    expect(lastShown()).toBe('60,010');
  });

  it('shows the ticker’s last trade when the venue publishes one', () => {
    reads.tickers = ticker('60020');
    reads.tape = [{ price: '60010' }];
    expect(lastShown()).toBe('60,020');
  });

  it('shows a dash while neither has a trade, never the mark', () => {
    reads.tickers = ticker(null);
    reads.tape = [];
    expect(lastShown()).toBe('—');
    reads.tape = null;
    expect(lastShown()).toBe('—');
  });
});
