// @vitest-environment happy-dom
import { overviews } from '@intafaced/savings-contract/examples';
import { act } from 'react';
import { flushSync } from 'react-dom';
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

// Catches: a press that asks nothing and then says "This request is for another wallet", because MetaMask is open.
it.each([
  ['laptop', OnLaptop],
  ['phone', SavingsPhone],
] as const)('says before the press that savings use the wallet we made, and opens it, on the %s', async (_name, Room) => {
  const me = { read: () => 'me', watch: () => () => undefined },
    [on, openOurs] = [vi.fn(async () => null), vi.fn(async () => undefined)];
  const shown = (now: SavingsNow, name: string | null) => {
    const brought = { read: () => name, watch: () => () => undefined },
      engine: Partial<SavingsPart> = { owner: me, wallet: me, brought, openOurs, now: still({ is: 'known', value: now, at: 1 }), on },
      host = document.createElement('div');
    document.body.append(host);
    act(() => createRoot(host).render(<Room {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />));
    const named = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words);
    return { text: host.textContent, form: host.querySelector('form')!, named };
  };
  const words = 'Savings only use your INTAFACED wallet, and MetaMask is open.',
    theirs = shown(overviews.off, 'MetaMask');
  expect(theirs.text).toContain(words);
  expect(theirs.named('Turn on savings')).toBeUndefined();
  await act(async () => theirs.form.requestSubmit());
  expect(on).not.toHaveBeenCalled();
  await act(async () => theirs.named('Open your INTAFACED wallet')!.click());
  expect(openOurs).toHaveBeenCalledOnce();
  // Off is never held up by which wallet is open.
  expect(shown(overviews.on, 'MetaMask').named('Turn off and withdraw all')?.disabled).toBe(false);
  const own = shown(overviews.off, null);
  expect(own.text).not.toContain(words);
  expect(own.named('Turn on savings')).toBeDefined();
});

// Catches: savings switched on by the press that only opens the wallet, because the same button became the one that confirms during that press.
it('opening the wallet we made switches nothing on', async () => {
  let name: string | null = 'MetaMask',
    tell = (): void => undefined;
  const me = { read: () => 'me', watch: () => () => undefined },
    on = vi.fn(async () => null),
    brought = { read: () => name, watch: (hear: () => void) => ((tell = hear), () => undefined) },
    openOurs = async (): Promise<void> => {
      name = null;
      flushSync(tell);
    },
    engine: Partial<SavingsPart> = {
      owner: me,
      wallet: me,
      brought,
      openOurs,
      now: still({ is: 'known', value: overviews.off, at: 1 }),
      on,
    },
    host = document.createElement('div');
  document.body.append(host);
  act(() => createRoot(host).render(<OnLaptop {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />));
  const named = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words);
  const pressed = named('Open your INTAFACED wallet')!;
  await act(async () => pressed.click());
  expect(named('Turn on savings')).toBeDefined();
  expect(named('Turn on savings')).not.toBe(pressed);
  // Nor does the second press of a double one.
  await act(async () => named('Turn on savings')!.click());
  await act(async () => host.querySelector('form')!.requestSubmit());
  expect(on).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(named('Turn on savings')!.disabled).toBe(false));
  await act(async () => named('Turn on savings')!.click());
  expect(on).toHaveBeenCalledOnce();
});

// Catches: a page that says everything has ended while the signature for it is missing, one that says so and has no way to give it, and MetaMask pressed for
// a signature that only the wallet we made can give.
it.each([
  ['laptop', OnLaptop],
  ['phone', SavingsPhone],
] as const)('switched off without the signature that ends it, the page says so and asks for that one, on the %s', async (_name, Room) => {
  const me = { read: () => 'me', watch: () => () => undefined },
    [end, off, on, openOurs] = [vi.fn(async () => null), vi.fn(async () => null), vi.fn(async () => null), vi.fn(async () => undefined)];
  const shown = (now: SavingsNow, name: string | null) => {
    const brought = { read: () => name, watch: () => () => undefined },
      engine: Partial<SavingsPart> = {
        owner: me,
        wallet: me,
        brought,
        openOurs,
        now: still({ is: 'known', value: now, at: 1 }),
        end,
        off,
        on,
      },
      host = document.createElement('div');
    document.body.append(host);
    act(() => createRoot(host).render(<Room {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />));
    const named = (words: string) => [...host.querySelectorAll('button')].filter((one) => one.textContent === words);
    return { text: host.textContent, named };
  };
  const says = 'Your approval for deposits is still valid. One signature ends it. No money moves.',
    ours = 'Open your INTAFACED wallet',
    stopping = { ...overviews.stopping, canSignStop: true },
    over = { ...overviews.off, moves: [], canSignStop: true };
  for (const now of [stopping, over]) {
    const open = shown(now, null);
    expect(open.text).toContain(says);
    expect(open.text).not.toContain('No more deposits');
    end.mockClear();
    await act(async () => open.named('End approval')[0]!.click());
    expect(end).toHaveBeenCalledOnce();
    const theirs = shown(now, 'MetaMask');
    expect(theirs.text).toContain(says);
    expect(theirs.text?.split('Savings only use your INTAFACED wallet, and MetaMask is open.')).toHaveLength(2);
    expect([theirs.named('End approval').length, theirs.named(ours).length]).toEqual([0, 1]);
    const ended = shown({ ...now, canSignStop: false }, null);
    expect([ended.text?.includes(says), ended.named('End approval').length]).toEqual([false, 0]);
  }
  // At the wallet they had before, that one signs, whichever is open.
  const before = shown({ ...overviews.elsewhere, state: 'off', plan: null, moves: [], canSignStop: true }, 'MetaMask');
  expect([before.named('End approval').length, before.named(ours).length]).toEqual([1, 0]);
  expect([off.mock.calls.length, on.mock.calls.length]).toEqual([0, 0]);
});
