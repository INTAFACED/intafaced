// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Depth, depthTotals } from './Depth';

const levels = [
  { price: '23.5', amount: '0.1' },
  { price: '24', amount: '0.2' },
];
afterEach(() => {
  vi.unstubAllGlobals();
});
// Catches: fractional lots gaining a rounding error or mutating the shared feed. Venue strings type-check either way.
it('accumulates exactly in venue order without changing the source', () => {
  expect(depthTotals(levels).map((r) => r.total)).toEqual(['0.1', '0.3']);
  expect(levels[0]?.price).toBe('23.5');
  expect(depthTotals([])).toEqual([]);
});
// Catches: reversing asks twice or submitting a formatted price. Arithmetic tests never click rendered rows.
it('keeps the best ask at the spread and selects the actual price on either side', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const div = document.createElement('div');
  const root = createRoot(div);
  const onPick = vi.fn(),
    onPickLast = vi.fn();
  try {
    await act(async () =>
      root.render(
        <Depth
          asks={levels}
          bids={[{ price: '22.7', amount: '0.21' }]}
          last="23.1"
          formatAmount={(x) => x}
          formatPrice={(p) => p + ' USD'}
          onPick={onPick}
          onPickLast={onPickLast}
          labels={{ caption: 'Book', price: 'Price', amount: 'Amount', spread: 'Spread', pick: (x, side) => side + x }}
        />,
      ),
    );
    expect([...div.querySelectorAll('tr[data-book-side]')].map((r) => r.lastElementChild?.textContent)).toEqual(['0.3', '0.1', '0.21']);
    const buttons = div.querySelectorAll('button');
    buttons.forEach((b) => b.click());
    expect(onPick.mock.calls).toEqual([
      ['24', 'ask'],
      ['23.5', 'ask'],
      ['22.7', 'bid'],
    ]);
    expect(onPickLast).toHaveBeenCalledWith('23.1');
  } finally {
    await act(async () => root.unmount());
  }
});
