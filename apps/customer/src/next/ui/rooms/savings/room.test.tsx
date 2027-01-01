// @vitest-environment happy-dom
import { overviews } from '@intafaced/savings-contract/examples';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { SavingsNow, SavingsPart } from '../../../plug/rooms/savings.ts';
import type { ScreenProps } from '../screen.ts';
import { Savings as OnLaptop } from './laptop.tsx';
import { SavingsPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: "switch it on again" on a page without a button for it, when they had switched it off after their last yes ran out.
it.each([
  ['laptop', OnLaptop],
  ['phone', SavingsPhone],
] as const)('switched off after the last yes ran out, there is a way to bring it back, on the %s', (_name, Room) => {
  const { stopping } = overviews;
  const button = (why: 'must_sign' | 'on_its_way'): HTMLButtonElement | null => {
    const now: SavingsNow = { ...stopping, held: null, savings: { ...stopping.savings!, canLeaveNow: '0', why } };
    const me = { read: () => 'me', watch: () => () => undefined };
    const engine: Partial<SavingsPart> = { owner: me, wallet: me, now: still({ is: 'known', value: now, at: 1 }) };
    const host = document.createElement('div');
    act(() => createRoot(host).render(<Room {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />));
    return host.querySelector('button[type=submit]');
  };
  const again = button('must_sign');
  expect(again?.textContent).toContain('Turn on again');
  expect(again?.disabled).toBe(false);
  expect(button('on_its_way')).toBeNull();
});

// Catches: savings at the wallet they had before that nobody can switch off, or a form that asks the new wallet for a yes the service refuses.
it.each([
  ['laptop', OnLaptop],
  ['phone', SavingsPhone],
] as const)('at the wallet they had before, savings are seen and can only be switched off, on the %s', async (_name, Room) => {
  const shown = (now: SavingsNow) => {
    const me = { read: () => 'me', watch: () => () => undefined },
      off = vi.fn(async () => null);
    const engine: Partial<SavingsPart> = { owner: me, wallet: me, now: still({ is: 'known', value: now, at: 1 }), off };
    const host = document.createElement('div');
    act(() => createRoot(host).render(<Room {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />));
    const button = [...host.querySelectorAll('button')].find((one) => one.textContent === 'Turn off and withdraw all');
    return { text: host.textContent, form: host.querySelector('form'), button, off };
  };
  const { elsewhere } = overviews,
    on = shown(elsewhere);
  expect(on.text).toContain('$802.18');
  expect(on.text).toContain('Held by your previous wallet, 0xe1e1…e1e1.');
  expect(on.text).not.toContain('Available in wallet');
  expect(on.form).toBeNull();
  await act(async () => on.button?.click());
  expect(on.off).toHaveBeenCalledOnce();

  const over = shown({ ...elsewhere, state: 'off', plan: null, moves: [] });
  expect(over.text).toContain('Savings is off.');
  expect([over.form, over.button]).toEqual([null, undefined]);
});
