// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { lockEnds } from '../../base/sign-in-lock.ts';
import type { Answer, PersonHere, Security, SignInLock, Standing } from '../../plug/person.ts';
import type { Plug } from '../../plug.ts';
import { ALL } from '../../speech/app/spanish/all.ts';
import { saidBy } from '../../speech/app/says.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { AccountForm } from './form.tsx';
import { Ways } from './parts.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
const inSpanish = saidBy(ALL);
const UNTIL = Date.parse('2027-01-04T06:05:00Z');
const own: SignInLock = { is: 'locked', by: 'you', until: null };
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

interface Here {
  lock: SignInLock;
  is?: Standing['is'] | null;
  proof?: boolean;
  letters?: boolean;
  answer?: Answer;
}
const personOf = ({ lock, is = 'open', proof = true, letters = true, answer }: Here): PersonHere =>
  partial<PersonHere>({
    security: still({
      is: 'known',
      at: 0,
      value: partial<Security>({
        lock,
        ways: proof ? [{ id: 'a', kind: 'authenticator', words: 'Authenticator', added: null, for: ['second step'] }] : [],
        idle: { seconds: null, range: { from: 60, to: 3600 } },
      }),
    }),
    standing: still(is ? { is: 'known', at: 0, value: partial<Standing>({ is, limits: [], brokenInto: null }) } : { is: 'loading' }),
    ...(letters ? { letters: partial<NonNullable<PersonHere['letters']>>({}) } : {}),
    can: () => true,
    before: () => ({ refused: null, takes: [] }),
    do: async () => answer ?? { result: 'done', words: '' },
    over: () => undefined,
  });
const go = vi.fn();
const show = async (what: 'ways' | 'password' | 'unlock', person: PersonHere): Promise<HTMLElement> => {
  go.mockClear();
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person }) })}>
        {what === 'ways' ? (
          <Ways go={go} />
        ) : (
          <AccountForm act={{ do: what === 'password' ? 'change password' : 'ask to unlock' }} back={() => undefined} go={go} />
        )}
      </HouseIs.Provider>,
    ),
  );
  return document.body;
};
const line = (): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('.y-row')].find((one) => one.textContent?.startsWith('Sign-in changes'));

// Catches: "Unlock" offered for a lock of Support's, for one nobody could read or while the account is frozen; and a lock that is told as nobody's.
it.each<[string, Here, string | null, string | null]>([
  ['their own', { lock: own }, 'You locked them.', 'ask to unlock'],
  [
    'their own, and the wait runs',
    { lock: { is: 'locked', by: 'you', until: UNTIL } },
    `You locked them and asked to unlock. The lock ends ${lockEnds(UNTIL)}.`,
    null,
  ],
  ['their own, frozen', { lock: own, is: 'frozen' }, 'You locked them. Unfreeze the account first.', null],
  [
    'their own, and whether it is frozen is unread',
    { lock: own, is: null },
    'You locked them. Whether you can unlock them can’t be read right now.',
    null,
  ],
  [
    'their own, with nothing to prove it by',
    { lock: own, proof: false },
    'You locked them. Unlocking needs a passkey or an authenticator, and your account has none.',
    'letters',
  ],
  ['one of Support’s', { lock: { is: 'locked', by: 'us', until: null } }, 'Support locked them. Only Support can unlock them.', 'letters'],
  [
    'one of Support’s, where nobody can be written to',
    { lock: { is: 'locked', by: 'us', until: null }, letters: false },
    'Support locked them. Only Support can unlock them.',
    null,
  ],
  ['one whose setter is unknown', { lock: { is: 'locked', by: null, until: null } }, 'Who locked them can’t be read right now.', 'letters'],
  ['an unread one', { lock: { is: 'unread' } }, 'Whether they are locked can’t be read right now.', null],
  ['one that is still read', { lock: { is: 'loading' } }, null, null],
  ['none', { lock: { is: 'open' } }, null, null],
])('the account says whose lock it is, and offers only what can end it: %s', async (_, here, words, leads) => {
  await show('ways', personOf(here));
  expect(line()?.querySelector('small')?.textContent ?? null).toBe(words);
  if (words) expect(inSpanish.whole(words)).not.toBeNull();
  expect(line()?.tagName ?? 'DIV').toBe(leads ? 'BUTTON' : 'DIV');
  if (!leads) return;
  await act(async () => line()!.click());
  expect(go.mock.calls).toEqual([[{ do: leads }]]);
});

// Catches: a change refused by the lock that says neither whose it is nor what ends it, and offers the same change again.
it.each<[string, Here, string]>([
  ['their own', { lock: own }, 'ask to unlock'],
  ['one of Support’s', { lock: { is: 'locked', by: 'us', until: null } }, 'letters'],
])('a change that the lock refuses leads to what ends it: %s', async (_, here, leads) => {
  const words = 'Sign-in changes are locked, so nothing changed.',
    page = await show('password', personOf({ ...here, answer: { result: 'refused', code: 'identity.security_locked', words } }));
  await act(async () => [...page.querySelectorAll<HTMLButtonElement>('form .press')].at(-1)!.click());
  expect(page.querySelector('[role=alert]')?.textContent).toBe(words);
  expect(page.querySelectorAll('form .press')).toHaveLength(0);
  await act(async () => line()!.click());
  expect(go.mock.calls).toEqual([[{ do: leads }]]);
});

// Catches: Support taking the lock over between the page and the press, and the form still offering the owner's way out.
it('stops asking for a proof once the service says that Support holds the lock', async () => {
  const ask = { id: 'x', words: '', good: ['authenticator'], until: Date.now() + 60_000 } as const,
    person: PersonHere = {
      ...personOf({ lock: { is: 'locked', by: 'us', until: null }, answer: { result: 'asks', ask } }),
      prove: async () => ({
        result: 'refused',
        code: 'identity.security_lock_by_support',
        words: 'Support locked them. Only Support can unlock them.',
      }),
    },
    page = await show('unlock', person);
  await act(async () => page.querySelector<HTMLButtonElement>('form .press')!.click());
  expect(page.querySelector('.y-prove')).not.toBeNull();
  await act(async () => page.querySelector<HTMLButtonElement>('.y-prove .press')!.click());
  expect(page.querySelector('.y-prove')).toBeNull();
  expect(page.querySelectorAll('form .press')).toHaveLength(0);
  await act(async () => line()!.click());
  expect(go.mock.calls).toEqual([[{ do: 'letters' }]]);
});

// Catches: one fact said twice, and a press that asks for an unlock nobody can have.
it('an unlock that can’t be asked for says why once, and where to go', async () => {
  const words = 'Support locked them. Only Support can unlock them.',
    person: PersonHere = { ...personOf({ lock: { is: 'locked', by: 'us', until: null } }), before: () => ({ refused: words, takes: [] }) },
    page = await show('unlock', person);
  expect(page.textContent!.split(words)).toHaveLength(2);
  expect(page.querySelectorAll('form .press')).toHaveLength(0);
  await act(async () => line()!.click());
  expect(go.mock.calls).toEqual([[{ do: 'letters' }]]);
});
