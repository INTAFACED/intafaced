// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Answer, PersonHere, Security } from '../../plug/person.ts';
import type { Plug } from '../../plug.ts';
import { hrefOf } from '../../places.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Act } from '../columns/trail.ts';
import { AccountForm } from './form.tsx';
import { AccountRoom } from './room.tsx';
import { AccountSheet } from './sheet.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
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

// Catches: reopening a signed-out device's account action (#17798), or reloading Home with that same action still in history (#17655).
it.each(['desktop', 'phone'])('a visitor can only sign in, and signing out clears the saved account page on %s', async (screen) => {
  const exit = { do: 'sign out' } as const,
    page = { k: 'account', act: exit } as const,
    leave = vi.fn(),
    send = vi.fn<PersonHere['do']>(async (): Promise<Answer> => ({ result: 'done', words: 'Signed out.' })),
    person = partial<PersonHere>({ can: () => false, before: () => ({ refused: null, takes: [] }), do: send }),
    show = async (as: 'visitor' | 'person') => {
      const plug = partial<Plug>({ person, who: still({ is: 'known', value: { as, name: null, blocked: null }, at: 0 }) });
      await act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug, leave, href: hrefOf })}>
            {screen === 'desktop' ? <AccountRoom trail={[page]} back={vi.fn()} shut={vi.fn()} /> : <AccountSheet act={exit} at={0} />}
          </HouseIs.Provider>,
        ),
      );
    };
  const previous = { state: history.state, url: location.href },
    loaded = vi.fn(),
    reload = vi.spyOn(location, 'reload').mockImplementation(() => loaded(location.pathname, history.state));
  try {
    const saved =
      screen === 'phone' ? { phone: 1, first: 'home', room: 'home', over: page } : { glass: 1, s: { room: 'account', trail: [page] } };
    history.replaceState(saved, '', '/uc/account');
    await show('visitor');
    expect(document.querySelector('form')).toBeNull();
    const enter = document.querySelector('button')!;
    expect(enter.textContent).toBe('Sign in');
    await act(async () => enter.click());
    expect(leave).toHaveBeenCalledWith({ room: 'door', part: 'account' });
    await show('person');
    expect(send).not.toHaveBeenCalled();
    expect(loaded).not.toHaveBeenCalled();
    expect(history.state).toEqual(saved);
    const confirm = document.querySelector<HTMLButtonElement>('form button')!;
    expect(confirm.textContent).toBe('Sign out');
    await act(async () => confirm.click());
    expect(send.mock.calls).toEqual([[exit]]);
    expect(loaded.mock.calls).toEqual([['/home', null]]);
  } finally {
    reload.mockRestore();
    history.replaceState(previous.state, '', previous.url);
  }
});

// Catches: the removal heading lost the selected passkey (#18083). An order can target the right ID while the heading names nothing.
it.each(['desktop', 'phone'])('names the selected passkey before confirming removal on %s', async (screen) => {
  const remove = { do: 'remove way in', id: 'second' } as const,
    security = partial<Security>({
      ways: [
        { id: 'first', kind: 'passkey', words: 'Home laptop', added: null, for: ['sign in'] },
        { id: 'second', kind: 'passkey', words: 'Travel phone', added: null, for: ['sign in'] },
      ],
      idle: { seconds: null, range: { from: 60, to: 3600 } },
    }),
    ask = vi.fn<PersonHere['do']>(async (): Promise<Answer> => ({
      result: 'asks',
      ask: { id: 'proof', words: 'Confirm removal', good: ['passkey'], until: 0 },
    })),
    person = partial<PersonHere>({
      security: still({ is: 'known', value: security, at: 0 }),
      can: () => false,
      before: () => ({ refused: null, takes: [] }),
      do: ask,
      over: () => undefined,
    }),
    house = partial<House>({ plug: partial<Plug>({ person }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        {screen === 'desktop' ? (
          <AccountRoom trail={[{ k: 'account', act: remove }]} back={() => undefined} shut={() => undefined} />
        ) : (
          <AccountSheet act={remove} at={0} />
        )}
      </HouseIs.Provider>,
    ),
  );
  expect(ask).toHaveBeenCalledWith(remove);
  expect(document.querySelector('.y-act h2, .y-head')?.textContent).toBe('Remove Travel phone');
  if (screen === 'desktop') expect(document.querySelector('.y-hand')?.getAttribute('aria-label')).toBe('Remove Travel phone');
});

// Catches: "your account has none" over nothing but "Try again", which can never work.
it.each([
  ['next.no_authenticator', { do: 'new recovery codes' }, 'Add an authenticator', 'add authenticator'],
  ['next.no_factor', { do: 'remove way in', id: 'first' }, 'Add a passkey', 'add passkey'],
] as const)('leads to what the account lacks: %s', async (code, wants, words, to) => {
  const go = vi.fn(),
    security = partial<Security>({
      ways: [{ id: 'first', kind: 'passkey', words: 'Home laptop', added: null, for: ['sign in'] }],
      idle: { seconds: null, range: { from: 60, to: 3600 } },
    }),
    person = partial<PersonHere>({
      security: still({ is: 'known', value: security, at: 0 }),
      can: () => false,
      before: () => ({ refused: null, takes: [] }),
      over: () => undefined,
      do: async (): Promise<Answer> => ({ result: 'refused', code, words: 'Your account has none.' }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person }) })}>
        <AccountForm act={wants} back={() => undefined} go={go} />
      </HouseIs.Provider>,
    ),
  );
  expect(document.body.textContent).toContain('Your account has none.');
  expect(document.body.textContent).not.toContain('Try again');
  const lead = [...document.querySelectorAll('button')].find((one) => one.textContent === words)!;
  await act(async () => lead.click());
  expect(go).toHaveBeenCalledExactlyOnceWith({ do: to });
});

// Catches: somebody without a passkey whose freeze waits for one, and one who adds it and isn't led back to the freeze they came from.
it.each([
  [
    { do: 'freeze', id: 'a break' },
    { do: 'freeze', id: 'a break' },
  ],
  [{ do: 'freeze' }, { do: 'freeze', id: 'my own reasons' }],
  [{ do: 'someone got in' }, { do: 'someone got in' }],
] as const)('offers a passkey before the freeze, holds nothing up and comes back: %o', async (from, back) => {
  const go = vi.fn<(act: Act) => void>(),
    words = 'Only Support can unfreeze it.',
    person = partial<PersonHere>({
      security: still({
        is: 'known',
        value: partial<Security>({ ways: [], open: [], idle: { seconds: null, range: { from: 60, to: 3600 } } }),
        at: 0,
      }),
      can: () => true,
      before: (order) => ({
        refused: null,
        takes: ['TEST rest'],
        ...(order.do === 'add passkey' ? {} : { warns: { words, first: 'add passkey' } }),
      }),
      over: () => undefined,
      do: async (order): Promise<Answer> =>
        order.do === 'add passkey'
          ? { result: 'done', words: 'Your passkey is ready.' }
          : { result: 'asks', ask: { id: 'proof', words: '', good: ['password'], until: 0 } },
    }),
    show = (one: Act) =>
      act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person }) })}>
            <AccountForm key={JSON.stringify(one)} act={one} back={() => undefined} go={go} />
          </HouseIs.Provider>,
        ),
      ),
    press = (name: string) => act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === name)!.click());
  await show(from);
  expect(document.querySelector('form')!.firstElementChild!.textContent).toContain(words);
  // The freeze itself stands there at once.
  expect(document.querySelector('input[type="password"]')).not.toBeNull();
  expect(document.body.textContent).toContain('Hold to freeze');
  await press('Add a passkey first');
  const adding = go.mock.lastCall![0];
  expect(adding.do).toBe('add passkey');
  // Whoever changes their mind is back with one press, and so is whoever has made it.
  await show(adding);
  await press('Back to the freeze');
  expect(go).toHaveBeenLastCalledWith(back);
  await press('Make my passkey');
  expect(document.body.textContent).toContain('Your passkey is ready.');
  go.mockClear();
  await press('Back to the freeze');
  expect(go).toHaveBeenCalledExactlyOnceWith(back);
});

// Catches: a change to the account left open for five minutes, which then says "start again" at every press and can't be started again.
it('starts again after the proof stood open for too long', async () => {
  let n = 0;
  const said = (): string => document.body.textContent ?? '',
    press = async (name: string): Promise<void> => {
      const one = [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
      await act(async () => one.click());
    },
    nothing = { read: () => ({ is: 'loading' as const }), watch: () => () => undefined },
    safe = { is: 'known' as const, value: partial<Security>({ ways: [], open: [] }), at: 0 },
    person = partial<NonNullable<Plug['person']>>({
      security: { ...nothing, read: () => safe },
      standing: nothing,
      devices: nothing,
      me: nothing,
      before: () => ({ refused: null, takes: [] }),
      over: () => undefined,
      do: async (): Promise<Answer> => ({
        result: 'asks',
        ask: { id: `${++n}`, words: 'Keep your account', good: ['passkey'], until: 0 },
      }),
      prove: async (ask): Promise<Answer> =>
        ask.id === '1'
          ? { result: 'refused', code: 'next.too_late', words: 'Timed out. Start again.' }
          : { result: 'done', words: 'Your account stays open.' },
    }),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug: partial<Plug>({ person }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <AccountForm act={{ do: 'keep account' }} back={() => undefined} go={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  await press('Confirm with my passkey');
  expect(said()).toContain('Start again');
  await press('Try again');
  await press('Confirm with my passkey');
  expect(said()).toContain('Your account stays open.');
});

// Catches: a wrong old password that shows only after the passkey, with nothing left on the page to type the right one in.
it('goes back to the passwords when the old one didn’t fit after the proof', async () => {
  const over = vi.fn(),
    nothing = { read: () => ({ is: 'loading' as const }), watch: () => () => undefined },
    person = partial<PersonHere>({
      security: still({
        is: 'known',
        value: partial<Security>({
          ways: [{ id: 'password', kind: 'password', words: 'Password', added: null, for: ['sign in'] }],
          open: [],
        }),
        at: 0,
      }),
      standing: nothing,
      devices: nothing,
      me: nothing,
      before: () => ({ refused: null, takes: [] }),
      over,
      do: async (): Promise<Answer> => ({ result: 'asks', ask: { id: '1', words: 'Change password', good: ['passkey'], until: 0 } }),
      prove: async (): Promise<Answer> => ({
        result: 'refused',
        code: 'auth.invalid_credentials',
        words: 'Wrong password.',
        field: 'now',
      }),
    }),
    press = async (name: string): Promise<void> => {
      const one = [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
      await act(async () => one.click());
    };
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person }) })}>
        <AccountForm act={{ do: 'change password' }} back={() => undefined} go={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  await press('Save password');
  expect(document.querySelector('[name="now"]')).toBeNull();
  await press('Confirm with my passkey');
  expect(document.body.textContent).toContain('Wrong password.');
  expect(document.querySelector('[name="now"]')?.getAttribute('aria-invalid')).toBe('true');
  expect(over).toHaveBeenCalledOnce();
});

// Catches: somebody who signs in by a mailed code and is asked for a current password they never had.
it('lets somebody without a password choose one over their mail', async () => {
  const nothing = { read: () => ({ is: 'loading' as const }), watch: () => () => undefined },
    person = partial<PersonHere>({
      security: still({
        is: 'known',
        value: partial<Security>({
          ways: [{ id: 'mail', kind: 'mailed code', words: 'so•••@example.com', added: null, for: ['sign in'] }],
          open: [],
        }),
        at: 0,
      }),
      standing: nothing,
      devices: nothing,
      me: nothing,
      before: () => ({ refused: null, takes: [] }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person }) })}>
        <AccountForm act={{ do: 'change password' }} back={() => undefined} go={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  expect([...document.querySelectorAll('input')].map(({ name }) => name)).toEqual(['password']);
  expect(document.body.textContent).toContain('Confirm it with the code we email you.');
});

// Catches: signing out clearing session and unmounting the form before p.do() resolves, skipping the reload to Home (#18759).
it('still reloads Home after sign-out resolves even if the form unmounted mid-flight', async () => {
  let finish!: (a: Answer) => void;
  const person = partial<PersonHere>({
    can: () => false,
    before: () => ({ refused: null, takes: [] }),
    do: () =>
      new Promise<Answer>((resolve) => {
        finish = resolve;
      }),
  });
  const plug = partial<Plug>({ person, who: still({ is: 'known', value: { as: 'person', name: null, blocked: null }, at: 0 }) });
  const previous = { state: history.state, url: location.href },
    loaded = vi.fn(),
    reload = vi.spyOn(location, 'reload').mockImplementation(() => loaded(location.pathname, history.state));
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, href: hrefOf })}>
          <AccountForm act={{ do: 'sign out' }} back={vi.fn()} go={vi.fn()} />
        </HouseIs.Provider>,
      ),
    );
    const confirm = document.querySelector<HTMLButtonElement>('form button')!;
    await act(async () => confirm.click());
    await act(async () => root.render(null));
    await act(async () => {
      finish({ result: 'done', words: 'Signed out.' });
      await Promise.resolve();
    });
    expect(loaded.mock.calls).toEqual([['/home', null]]);
  } finally {
    reload.mockRestore();
    history.replaceState(previous.state, '', previous.url);
  }
});
