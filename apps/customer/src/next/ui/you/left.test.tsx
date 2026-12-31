// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PayItem, Pay } from '../../plug/pay.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import { WhatIsLeft } from './left.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
const weekly: PayItem = {
  id: 'p1',
  kind: 'payment',
  way: 'out',
  who: { handle: 'maya', was: null, lastPaid: null },
  amount: '20',
  note: null,
  at: 1,
  state: 'not paid',
  final: false,
  waits: null,
  ends: null,
  may: ['finish'],
  proof: null,
  heldBack: true,
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
const page = async (item: PayItem, frozen: boolean, phone: boolean): Promise<string> => {
  const now = { is: 'known' as const, value: [item], at: 0 },
    items = { read: () => now, watch: () => () => undefined },
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
      plug: partial<Plug>({ pay: partial<Pay>({ items }) }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <WhatIsLeft frozen={frozen} phone={phone} />
      </HouseIs.Provider>,
    ),
  );
  return document.body.textContent ?? '';
};

// Catches: a payment that nobody paid, gone from the page that asked about it as soon as the account is open.
it.each([false, true])('still asks about a payment that fell due once the account is open again, phone: %s', async (phone) => {
  expect(await page(weekly, true, phone)).toContain('You decide this$20 to @maya');
  const open = await page(weekly, false, phone);
  expect(open).toContain('You decide this$20 to @maya');
  expect(open).toContain('Pay it now or leave it.');
  // Paid since, or past its time: nothing is left to decide, and an open account says nothing else here.
  expect(await page({ ...weekly, state: 'arrived', final: true }, false, phone)).toBe('');
  expect(await page({ ...weekly, state: 'on its way', heldBack: false }, false, phone)).toBe('');
});
