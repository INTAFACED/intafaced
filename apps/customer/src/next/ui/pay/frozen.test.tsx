// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Known, Plug } from '../../plug.ts';
import type { Payee, PayNow, PayProblem } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import { HouseIs } from '../columns/kit.tsx';
import { Opens } from '../phone/opens.ts';
import { GlassPay } from './glass.tsx';
import { PhonePay } from './phone.tsx';
import type { PayAsked } from './form.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const LIMIT = 'Your limit lets $100.00 go now.';
const OVER: readonly PayProblem[] = [{ field: 'amount', words: LIMIT, weight: 'stops' }],
  STOPS = partial<PayNow>({ stopped: true });
const plugOf = (is: Standing['is'], more: Partial<PayNow>, problems: readonly PayProblem[]): Plug =>
  partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(known(partial<Standing>({ is }))) }),
    pay: partial<NonNullable<Plug['pay']>>({
      now: still(known(partial<PayNow>({ most: '500', off: null, today: { left: '100', more: null }, ...more }))),
      people: still(known([])),
      items: still(known([])),
      look: () => problems,
    }),
  });
let root: Root,
  time = 0;
const leave = vi.fn();
const says = async (is: Standing['is'], what: JSX.Element, more: Partial<PayNow> = {}, problems = OVER): Promise<string> => {
  await act(async () =>
    root.render(
      <HouseIs key={++time} value={partial<ComponentProps<typeof HouseIs>['value']>({ plug: plugOf(is, more, problems), leave })}>
        <Opens value={vi.fn()}>{what}</Opens>
      </HouseIs>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  return document.body.textContent ?? '';
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const asked: PayAsked = { way: 'pay', amount: '200', who: [partial<Payee>({ handle: 'ann' })] };
const forms: readonly [string, (asked: PayAsked) => JSX.Element][] = [
  ['laptop', (a) => <GlassPay asked={a} address={() => {}} flows={() => {}} />],
  ['phone', (a) => <PhonePay asked={a} at={1} />],
];
// Catches: "Your limit lets $100.00 go now" on the form of a frozen account, as if a part of it could still be paid.
it.each(forms)(
  'the form on the %s says that the account is frozen, and nothing about a limit or what there is to pay with',
  async (_, form) => {
    const words = await says('frozen', form(asked));
    expect(words).toContain('Your account is frozen, so nothing goes out.');
    expect(words).not.toMatch(/limit|\$500/);
    // Asking somebody for money still goes.
    expect(await says('frozen', form({ ...asked, way: 'ask' }))).not.toContain('Your account is frozen');
  },
);
it.each(forms)('the form on the %s says the limit while the account is open', async (_, form) => {
  const words = await says('open', form(asked));
  expect(words).toContain(LIMIT);
  expect(words).not.toContain('frozen');
});

// Catches: somebody who stopped payments fills the whole form in and holds to pay, or reads that their limit lets some of it go tomorrow.
it.each(forms)('the form on the %s says first that payments are stopped, and its button leads to where they go again', async (_, form) => {
  for (const a of [asked, { way: 'pay' } as const]) {
    leave.mockClear();
    const words = await says('open', form(a), STOPS);
    expect(words).toContain('You stopped payments, so nothing goes out.');
    expect(words.indexOf('You stopped payments')).toBeLessThan(words.indexOf('They get'));
    expect(words).not.toMatch(/limit|\$500|tomorrow/);
    const button = [...document.querySelectorAll('button')].find((one) => one.textContent?.startsWith('Let them go again'));
    await act(async () => void button!.click());
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(leave).toHaveBeenCalledExactlyOnceWith({ room: 'more', part: 'limits' });
  }
  // Asking somebody for money still goes, and a freeze is said before this.
  expect(await says('open', form({ ...asked, way: 'ask' }), STOPS)).not.toContain('You stopped payments');
  const frozen = await says('frozen', form(asked), STOPS);
  expect(frozen).toContain('Your account is frozen');
  expect(frozen).not.toContain('Let them go again');
});

// Catches: the reason that nobody can pay now stands in the form and again at its foot, and a third time over the phone's keyboard.
it.each(forms)('the form on the %s says once that payments are paused, before and after it is filled in', async (_, form) => {
  const why = 'Payments are paused for everybody right now. You can still ask for money, and send to an address.';
  const paused = partial<PayNow>({ off: why, halted: true });
  const looks = [{ field: 'account', words: why, weight: 'stops' }] as const;
  const times = (words: string): number => words.split('Payments are paused').length - 1;
  for (const a of [asked, { way: 'pay' } as const]) {
    expect(times(await says('open', form(a), paused, looks))).toBe(1);
    await act(async () => document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.focus());
    expect(times(document.body.textContent ?? '')).toBe(1);
  }
  // Asking somebody for money still goes.
  expect(times(await says('open', form({ ...asked, way: 'ask' }), paused, looks))).toBe(0);
});
