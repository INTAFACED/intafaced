// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Known, Plug } from '../../plug.ts';
import type { Money } from '../../plug/money.ts';
import type { Payee, PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import { HouseIs } from '../columns/kit.tsx';
import { Opens } from '../phone/opens.ts';
import { GlassPay } from './glass.tsx';
import { PhonePay } from './phone.tsx';
import type { PayAsked } from './form.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const LIMIT = 'Your limit lets $1,000.00 go now.',
  leave = vi.fn();
type Today = NonNullable<PayNow['today']>;
const plugOf = (most: string, raise: Today['raise']): Plug =>
  partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(known(partial<Standing>({ is: 'open' }))) }),
    // Trading has enough, so whatever the wallet lacks could be brought from there.
    money: partial<Money>({
      moves: still(known([])),
      preview: () => partial<ReturnType<Money['preview']>>({ problems: [], fee: '1' }),
    }),
    pay: partial<NonNullable<Plug['pay']>>({
      now: still(
        known(partial<PayNow>({ most, off: null, today: { left: '1000', more: null, raise }, keeps: { left: '1000', words: LIMIT } })),
      ),
      people: still(known([])),
      items: still(known([])),
      look: () => [{ field: 'amount', words: LIMIT, weight: 'stops' }],
      find: async (handle) => partial<Payee>({ handle }),
    }),
  });
let root: Root;
const says = async (amount: string, form: (asked: PayAsked) => JSX.Element, most: string, raise?: Today['raise']): Promise<string[]> => {
  const asked: PayAsked = { way: 'pay', amount, who: [partial<Payee>({ handle: 'ann' })] };
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug: plugOf(most, raise), leave })}>
        <Opens value={vi.fn()}>{form(asked)}</Opens>
      </HouseIs>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  return [...document.querySelectorAll('button')].map((one) => one.textContent ?? '');
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
  leave.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const RAISE = 'Raise your daily limit',
  brings = (all: readonly string[]): boolean => all.some((one) => one.startsWith('Bring'));
const forms: readonly [string, (asked: PayAsked) => JSX.Element][] = [
  ['laptop', (a) => <GlassPay asked={a} address={() => {}} flows={() => {}} />],
  ['phone', (a) => <PhonePay asked={a} at={1} />],
];
// Catches: "Bring $1,134 from trading first", for a dollar, before a payment that the limit refuses all the same.
it.each(forms)('above the limit the form on the %s offers the higher one and never to bring money', async (_, form) => {
  const buttons = await says('1500', form, '400', { to: '5000', waits: null });
  expect(brings(buttons)).toBe(false);
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent?.startsWith(RAISE))!.click());
  await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
  expect(leave).toHaveBeenCalledExactlyOnceWith({ room: 'more', part: 'limits' });
});
it.each(forms)('offers none on the %s where it wouldn’t help, and brings money where only that is missing', async (_, form) => {
  const waits = { day: '5000', from: Date.now() + 3_600_000 };
  for (const [amount, raise] of [
    ['5001', { to: '5000', waits: null }],
    ['1500', { to: '5000', waits }],
    ['1500', undefined],
  ] as const) {
    const buttons = await says(amount, form, '400', raise);
    expect(buttons.some((one) => one.startsWith(RAISE))).toBe(false);
    expect(brings(buttons)).toBe(false);
  }
});
it.each(forms)('brings what is missing on the %s where the limit lets it go', async (_, form) => {
  expect(brings(await says('900', form, '400', { to: '5000', waits: null }))).toBe(true);
});
