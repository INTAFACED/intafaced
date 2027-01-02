// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type { Account, Draft, Known, Live, Market, Plug, Position } from '../../../plug';
import { Engine } from '../core';
import { KeepContext, SizeCell, useKeep } from './Keep';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const position = partial<Position>({ market: 'X-PERP', side: 'long', size: '10', value: '1000', mark: '100', entry: '100', openedAt: 1 });
const review = vi.fn<(draft: Draft) => Promise<null>>(() => Promise.resolve(null));
const plug = partial<Plug>({
  mode: 'test',
  positions: live([position]),
  markets: live([partial<Market>({ id: 'X-PERP', base: 'X', sizeStep: '0.1' })]),
  account: live(partial<Account>({ equity: '1000' })),
  holds: live([]),
  review: review as never,
});
function Row() {
  const keep = useKeep(true);
  return (
    <KeepContext.Provider value={keep}>
      <table>
        <tbody>
          <tr>
            <SizeCell row={position} />
          </tr>
        </tbody>
      </table>
      <button id="review" disabled={!!keep.bad.size} onClick={keep.submit} />
      {keep.window}
    </KeepContext.Provider>
  );
}
afterEach(() => {
  document.body.innerHTML = '';
  review.mockClear();
});

// Catches: "0,5" to keep of ten that keeps five, because the comma was taken for nothing.
test.each([
  ['0,5', '0.95'],
  ['2.5', '0.75'],
  // 8.75 of it would go, in steps of 0.1: never more than was asked.
  ['12,5%', '0.87'],
  ['1,5,5', undefined],
  // Twelve hundred of ten is refused, as the app writes thousands: never 1.2, which would close nearly all of it.
  ['1,200', undefined],
])('a size to keep of %s closes %s', async (typed, share) => {
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById('root')!);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Row />
      </Engine.Provider>,
    ),
  );
  await act(async () => document.querySelector<HTMLButtonElement>('.keepStart')!.click());
  const field = document.querySelector<HTMLInputElement>('.keepSize input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, typed);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field.value).toBe(typed);
  // The files of the review came with the press on the size.
  await act(async () => vi.dynamicImportSettled());
  await act(async () => document.querySelector<HTMLButtonElement>('#review')!.click());
  const sent = review.mock.lastCall?.[0];
  expect(sent?.do === 'close' ? sent.share : undefined).toBe(share);
  await act(async () => root.unmount());
});
