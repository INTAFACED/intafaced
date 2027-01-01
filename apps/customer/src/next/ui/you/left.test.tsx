// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PayItem, Pay } from '../../plug/pay.ts';
import type { Plug } from '../../plug.ts';
import type { DueBill } from '../../plug/payday.ts';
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

// Catches: "Pay now", yes, and the line is gone without a word about what came of it.
// Also: "Going back to Spending" to somebody whose dollars live in their own wallet, where nobody finds them in Spending.
it.each([
  ['Pay now', undefined, 'Being paid'],
  ['Take it back', 'wallet', 'Going back to your wallet'],
  ['Take it back', 'spending', 'Going back to Spending'],
  ['Take it back', undefined, 'Going back to Spending'],
] as const)('keeps what came of "%s" once the bill is gone from the list, dollars in: %s', async (answer, dollarsIn, came) => {
  const bill: DueBill = {
      id: 'b',
      name: 'Water',
      amount: '60',
      dueAt: '2027-01-02T00:00:00Z',
      stage: 'reserved',
      receipt: null,
    },
    listeners = new Set<() => void>(),
    of = (bills: readonly DueBill[]) => ({
      is: 'known' as const,
      at: 0,
      value: { weekly: true, rule: null, moves: [], bills: [...bills], dollarsIn },
    });
  let now = of([{ ...bill, pause: '5' }]);
  const plug = partial<Plug>({
    payPlan: {
      read: () => now,
      watch: (tell) => {
        listeners.add(tell);
        return () => listeners.delete(tell);
      },
    },
    editPayday: vi.fn(async () => {
      now = of([{ ...bill, stage: 'paid', receipt: 'r' }]);
      listeners.forEach((tell) => tell());
      return true as const;
    }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug })}>
        <WhatIsLeft frozen={false} />
      </HouseIs.Provider>,
    ),
  );
  const press = (words: string) => act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  await press(answer);
  await press('Yes');
  expect(document.body.textContent).toContain('Decided');
  expect(document.body.textContent).toContain(came);
  expect(document.body.textContent).not.toContain('You decide');
});
