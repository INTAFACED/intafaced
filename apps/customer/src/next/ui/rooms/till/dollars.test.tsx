// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import type { Pay, Payee, PayItem, PayNow } from '../../../plug/pay.ts';
import { SPANISH } from '../../../speech/spanish.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { GlassPay } from '../../pay/glass.tsx';
import { paidFor } from '../../pay/form.ts';
import { limitWords } from '../../pay/limit-words.ts';
import { Dollars } from './dollars.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 }),
  beans: Payee = { handle: 'test_beans', was: null, lastPaid: 1 },
  milk: Payee = { handle: 'test_milk', was: null, lastPaid: 1 },
  paid = (some: Partial<PayItem> = {}): PayItem => ({
    id: 'p1',
    kind: 'payment',
    way: 'out',
    who: beans,
    amount: '120',
    note: 'INV-204',
    at: Date.now(),
    state: 'arrived',
    final: true,
    waits: null,
    ends: null,
    may: [],
    proof: null,
    ...some,
  });
let box: HTMLElement, root: Root, opened: (Page | null)[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  opened = [];
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const plugOf = (pay: Pay): Plug =>
  partial<Plug>({
    pay,
    markets: live([]),
    holdings: live([]),
    positions: live([]),
    who: live({ as: 'person', name: 'TEST', next: null } as never),
    account: still({ is: 'loading' }),
    money: partial<NonNullable<Plug['money']>>({ ways: live([]), people: live([]) }),
  });
const leave = vi.fn();
function draw(items: readonly PayItem[], what: JSX.Element, now: Partial<PayNow> = {}): string {
  const pay = partial<Pay>({
    here: live(true),
    now: live({ most: '620.409', off: null, links: true, ...now }),
    people: live([beans, milk]),
    items: live(items),
    elsewhere: live([]),
    look: () => [],
    find: async () => null,
  });
  const house = partial<House>({ plug: plugOf(pay), open: (_lane, _at, _id, page) => void opened.push(page), leave });
  act(() => root.render(<HouseIs.Provider value={house}>{what}</HouseIs.Provider>));
  return box.textContent;
}
const form = (note?: string): JSX.Element => (
  <GlassPay
    key={note}
    asked={{ supplier: 'simulated', who: [beans], amount: '120', ...(note ? { note } : {}) }}
    address={vi.fn()}
    flows={vi.fn()}
  />
);
const go = (): HTMLButtonElement => box.querySelector<HTMLButtonElement>('.m-go')!;

// Catches: a supplier who is paid twice because nobody at the shop knew that this invoice was paid last week.
it('says that an invoice was paid before, however its number is written', () => {
  const last = paid();
  for (const as of ['INV-204', 'inv 204', ' Inv204 ']) expect(paidFor([last], beans, as)).toBe(last);
  expect(paidFor([last], beans, 'INV-205')).toBeNull();
  expect(paidFor([last], milk, 'INV-204')).toBeNull();
  // What never left isn't paid, and a name that is somebody else's now wasn't the one who got it.
  expect(paidFor([paid({ state: 'never left' }), paid({ state: 'not paid' })], beans, 'INV-204')).toBeNull();
  expect(paidFor([paid({ who: { ...beans, other: true } })], beans, 'INV-204')).toBeNull();
  // No number is no invoice.
  expect(paidFor([paid({ note: null })], beans, '–')).toBeNull();
  expect(draw([last], form('inv 204'))).toContain('You already paid @test_beans $120.00 for this invoice');
  expect(draw([paid({ state: 'unsure' })], form('inv 204 '))).toContain('may be on its way. Not confirmed yet.');
  expect(draw([last], form('INV-205'))).not.toContain('already');
});
it('reviews nothing for a supplier before the invoice is named, and then exactly that', () => {
  expect(draw([], form())).toContain('Say which invoice');
  expect(go().disabled || go().getAttribute('aria-disabled')).toBeTruthy();
  act(() => go().click());
  expect(opened).toEqual([]);
  draw([], form('INV-204'));
  act(() => go().click());
  expect(opened).toMatchObject([{ k: 'surepay', draft: { do: 'pay', to: beans, amount: '120', note: 'INV-204', supplier: true } }]);
});
// Catches: a shop that learns of its limit for 24 hours only when its first big supplier isn't paid, and one that reads of it at every small bill.
it('says what the limit lets go before a supplier bill meets it, and leads to the limit itself', () => {
  const words = 'Your limit lets $150 go now, and $850 more from 14:05.',
    more = { from: new Date().setHours(14, 5, 0, 0), amount: '850' },
    at = (left: string): Partial<PayNow> => ({ today: { left, more }, keeps: { left, words } });
  // 120 of 151 is well within it, and 120 of 150 isn't.
  expect(draw([], form('INV-204'), at('151'))).not.toContain('limit');
  expect(draw([], form('INV-204'), at('150'))).toContain(words);
  // The wallet has more than that, so the way to the limit stands over the form already.
  expect(box.querySelector('.pay-limit button')).toBeNull();
  draw([], form('INV-204'), { ...at('150'), most: '150' });
  act(() => box.querySelector<HTMLButtonElement>('.pay-limit button')!.click());
  expect(leave).toHaveBeenCalledWith({ room: 'more', part: 'limits' });
  // Nobody has said that there is one.
  expect(draw([], form('INV-204'))).not.toContain('limit');
  expect(limitWords({ most: '900', off: null, links: true, today: { left: '150', more } }, SPANISH)).toMatch(
    /^Tu límite deja salir US\$\s150,00 por ahora\. Más desde 14:05: US\$\s850,00\.$/,
  );
});
// Catches: what the owner paid privately, read by whoever stands at the counter.
it('shows the dollars there are, never a cent more, and only what suppliers were paid', () => {
  const says = draw(
    [
      paid({ supplier: true, state: 'on its way' }),
      paid({ id: 'p2', who: milk, amount: '33.5', note: 'Birthday' }),
      paid({ id: 'p3', way: 'in', who: milk, amount: '9' }),
    ],
    <Dollars pays={vi.fn()} opens={vi.fn()} back={vi.fn()} />,
  );
  expect(says).toContain('$620.40');
  expect(says).toContain('INV-204 · On its way');
  expect(says).not.toContain('Birthday');
  expect(box.querySelectorAll('li')).toHaveLength(1);
});
