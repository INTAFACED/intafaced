// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { LONGEST_MS } from './in-turn.ts';
import { AccountSheet } from './sheet.tsx';

type Person = NonNullable<Plug['person']>;
type Of<L> = L extends Live<infer T> ? T : never;
type Who = Of<Plug['who']>;
const partial = <T,>(one: Partial<T>): T => one as T;
/** Something that is still being read, until `comes`. */
function later<T>(value: unknown): Live<T> & { comes(): void } {
  let now: Known<T> = { is: 'loading' };
  const tell = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => (tell.add(f), () => tell.delete(f)),
    comes() {
      now = { is: 'known', value: value as T, at: 0 };
      for (const f of tell) f();
    },
  };
}
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function open() {
  const late = {
      telling: later<Of<NonNullable<Person['telling']>>>({ ways: [], about: [] }),
      next: later<Of<NonNullable<Plug['nextDoor']>>>([]),
      inbox: later<Of<NonNullable<Plug['daily']>['inbox']>>({
        unread: 0,
        list: [{ id: 'm', title: 'Order filled', words: 'Bought', about: 'money', weight: 'calm', at: 1, read: true }],
      }),
      paid: later<Of<NonNullable<Plug['pay']>['items']>>([]),
      devices: later<Of<Person['devices']>>({ waiting: [], list: [{ id: 'd', name: 'Phone', here: true, signedIn: true, used: 1 }] }),
      reach: later<Of<Person['reach']>>([{ id: 'r', of: 'mail', words: 'Your email', gets: [], stops: 'Your passkey' }]),
      me: later<Of<Person['me']>>({ id: 'u', handle: 'maya', findable: true, email: null }),
      security: later<Of<Person['security']>>({
        ways: [],
        open: [],
        idle: { seconds: null },
        asksForPasskey: false,
        recoveryCodesLeft: null,
      }),
      here: later<Of<NonNullable<Plug['protected']>['here']>>(false),
      standing: later<Of<Person['standing']>>({ is: 'open', limits: [], brokenInto: null, closing: null }),
    },
    who = later<Who>({ as: 'person' }),
    plug = partial<Plug>({
      mode: 'practice',
      who,
      person: partial<Person>({
        telling: late.telling,
        devices: late.devices,
        reach: late.reach,
        me: late.me,
        security: late.security,
        standing: late.standing,
        can: () => false,
        wallets: later({ here: [], used: null, made: null }),
        picking: partial<NonNullable<Person['picking']>>({ set: vi.fn() }),
      }),
      protected: partial<NonNullable<Plug['protected']>>({ here: late.here }),
      daily: partial<NonNullable<Plug['daily']>>({ inbox: partial<NonNullable<Plug['daily']>['inbox']>(late.inbox) }),
      pay: partial<NonNullable<Plug['pay']>>({ items: late.paid }),
      nextDoor: late.next,
    });
  who.comes();
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <AccountSheet act={undefined} at={0} />
      </HouseIs.Provider>,
    ),
  );
  return late;
}
/** What stands over each thing that can be pressed, by the words on it. The name at the top is one line, whichever it is. */
function over(): Map<string, string> {
  const all = new Map<string, string>(),
    page = document.querySelector('.sh-body')!;
  for (const one of page.querySelectorAll('button')) {
    const range = document.createRange();
    range.setStartAfter(page.querySelector('.y-name')!);
    range.setEndBefore(one);
    // Two rows can say the same, such as "Sign out": the second counts as another one.
    const words = one.textContent!;
    all.set(all.has(words) ? `${words}, again` : words, range.toString());
  }
  return all;
}

// Catches: "Your wallet" and "Freeze everything" pushed down by what was read late above them, so that a quick press lands beside them (1 Jan 2027).
it.each(['the last first', 'the first first'])('moves nothing that can be pressed while the account is read, %s', async (way) => {
  const late = await open(),
    order = Object.values(late);
  if (way === 'the first first') order.reverse();
  let was = over();
  for (const one of order) {
    await act(async () => one.comes());
    const now = over();
    for (const [words, above] of was) expect(now.get(words), words).toBe(above);
    was = now;
  }
  expect([...was.keys()].some((words) => words.startsWith('Your wallet'))).toBe(true);
  expect([...was.keys()].some((words) => words.startsWith('Freeze everything'))).toBe(true);
});

// Catches: an account that can't be frozen because one answer about something else never came.
it('shows the whole page after a while, whatever is still out', async () => {
  await open();
  expect(document.body.textContent).not.toContain('Freeze everything');
  await act(async () => vi.advanceTimersByTime(LONGEST_MS));
  expect(document.body.textContent).toContain('Freeze everything');
  expect(document.body.textContent).toContain('Your wallet');
});
