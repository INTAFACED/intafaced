// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Draft, Known, Market, Plug, Preview } from '../../plug.ts';
import { useFirstReview } from './first-review.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const BTC = partial<Market>({ id: 'BTC-PERP', base: 'BTC', kind: 'perp', priceStep: () => '1' }),
  ORDER: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '100' },
    kind: 'market',
    leverage: '1',
    stop: '98000',
    target: 'none',
  },
  SEEN = partial<Preview>({ size: '0.00099', effect: 'opens', ifStop: '-3.104', exits: { stop: '98000', target: null }, problems: [] });
function says(draft: Draft, ordered = false, v: Preview = SEEN): string {
  const plug = partial<Plug>({
      mode: 'practice',
      who: still(known({ as: 'person', name: 'TEST', blocked: null } as never)),
      account: still(known(partial<Account>({ hasPlacedOrder: ordered }))),
      positions: still(known([])),
      fills: still(known([])),
    }),
    box = document.createElement('div'),
    root = createRoot(box),
    One = () => {
      const first = useFirstReview(plug, draft, BTC, v);
      return first ? (
        <p>
          {first.title}: {first.line}
        </p>
      ) : null;
    };
  act(() => root.render(<One />));
  const text = box.textContent ?? '';
  act(() => root.unmount());
  return text;
}

// Catches: a loss rounded down, and the short review on an order that is more than its one sentence says.
test('a first order at the market with its stop is said in one sentence, and every other one keeps the whole review', () => {
  expect(says(ORDER)).toBe('Buy BTC: Buys 0.00099 BTC. If BTC falls to 98,000, it sells for a loss of about $3.11, fees included.');
  expect(says(ORDER, true)).toBe('');
  const more: Partial<Extract<Draft, { do: 'open' }>>[] = [{ target: '120000' }, { leverage: '5' }, { kind: 'limit', price: '90000' }];
  for (const one of more) expect(says({ ...ORDER, ...one } as Draft)).toBe('');
  expect(says({ ...ORDER, stop: 'none' }, false, { ...SEEN, ifStop: null, exits: { stop: null, target: null } } as Preview)).toBe('');
});
