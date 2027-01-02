// @vitest-environment happy-dom
/** A right click on a row: what it offers, and that each line opens what its button opens and sends nothing. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Market, Order, Plug, Position } from '../../../plug';
import { Engine, Shell } from '../core';
import { useRowMenu } from './RowMenu';
import './RowMenuList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 1 });
const eth = partial<Position>({
  market: 'ETH-PERP',
  side: 'short',
  size: '1',
  entry: '2000',
  mark: '1900',
  breakEven: '1998',
  marginMode: 'isolated',
  guardsRead: 'known',
  stop: { trigger: '2050', result: '-52' } as Position['stop'],
  guards: [{ orderId: 's', kind: 'stop', trigger: '2050', covers: '1', state: 'armed', rests: 'exchange' }],
});
const order = (id: string) =>
  partial<Order>({ id, market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '44000', size: '1', filled: '0' });
const shell = { review: vi.fn(), prepare: vi.fn(), popup: vi.fn() };
let root: Root;

function List() {
  const { on, menu } = useRowMenu(({ dataset }) =>
    dataset.row === 'ETH-PERP'
      ? { is: 'position', market: 'ETH-PERP' }
      : dataset.row === 'a'
        ? { is: 'order', id: 'a' }
        : { is: 'market', market: 'BTC-PERP' },
  );
  return (
    <div {...on}>
      {['ETH-PERP', 'a', 'BTC-PERP'].map((row) => (
        <p key={row} data-row={row}>
          <button>{row}</button>
        </p>
      ))}
      {menu}
    </div>
  );
}
const show = (changes: Partial<Plug> = {}) =>
  act(async () =>
    root.render(
      <Engine.Provider
        value={partial<Plug>({
          mode: 'test',
          positions: live([eth]),
          orders: live([order('a'), order('b')]),
          markets: live(
            ['ETH', 'BTC'].map((base) => partial<Market>({ id: base + '-PERP', base, kind: 'perp', open: true, priceStep: () => '0.1' })),
          ),
          ...changes,
        })}
      >
        <Shell.Provider value={shell as never}>
          <List />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
const right = async (row: string) => {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
  await act(async () => void document.querySelector(`[data-row="${row}"]`)!.dispatchEvent(e));
  await act(async () => vi.dynamicImportSettled());
  return e.defaultPrevented;
};
const lines = () => [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
const choose = (words: string) =>
  act(async () =>
    lines()
      .find((b) => b.textContent === words)!
      .click(),
  );

beforeEach(() => {
  for (const one of Object.values(shell)) one.mockClear();
  HTMLElement.prototype.showPopover ??= () => {};
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: a line that acts on another trade than the row under the hand, adds to the wrong side, or sends without a review.
test('a position offers to add, protect, reverse and leave, each for that row and with its review', async () => {
  await show();
  expect(await right('ETH-PERP')).toBe(true);
  expect(lines().map((b) => b.textContent)).toEqual([
    'Add to short',
    'Stop loss and take profit',
    'Stop loss to entry',
    'Add or remove margin',
    'Reverse position',
    'Close half',
    'Close position',
  ]);
  await choose('Close half');
  expect(shell.review.mock.calls).toEqual([[{ do: 'close', kind: 'market', market: 'ETH-PERP', share: '0.5' }]]);
  expect(lines()).toEqual([]);
  await right('ETH-PERP');
  await choose('Add to short');
  expect(shell.prepare.mock.calls).toEqual([[{ action: 'Sell at market', market: 'ETH-PERP', size: true }]]);
});

test('an order is changed or cancelled by its own name, and a market opens a draft', async () => {
  await show();
  await right('a');
  await choose('Cancel order');
  expect(shell.review).toHaveBeenLastCalledWith({ do: 'cancel', orders: ['a'] });
  await right('a');
  await choose('Cancel all BTC orders');
  expect(shell.review).toHaveBeenLastCalledWith({ do: 'cancel', orders: 'all', market: 'BTC-PERP' });
  await right('BTC-PERP');
  await choose('Sell / Short');
  expect(shell.prepare).toHaveBeenLastCalledWith({ action: 'Sell at market', market: 'BTC-PERP', size: true });
});

// Catches: a menu of trades over an account somebody only looks at.
test('offers nothing where nobody can trade, and leaves the browser its own menu', async () => {
  await show({ mode: 'watching' });
  expect(await right('ETH-PERP')).toBe(false);
  expect(lines()).toEqual([]);
});
