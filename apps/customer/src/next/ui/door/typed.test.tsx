// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Door } from '../../plug/person.ts';
import DoorSheet, { type DoorPart } from './index.tsx';
import { forgetTyped, typed } from './typed.ts';

let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  forgetTyped();
  document.body.innerHTML = '<div></div>';
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const about = (email: string): Door => ({
  at: 'about you',
  email,
  countries: [
    { code: 'DE', name: 'Germany' },
    { code: 'ID', name: 'Indonesia' },
  ],
  here: 'ID',
  password: 'Use at least 12 characters.',
  minAge: null,
  invite: null,
});
const show = async (at: Door, part: DoorPart | null = 'new'): Promise<ReturnType<typeof cell<Door>>> => {
  const door = cell<Door>({ is: 'known', value: at, at: 0 });
  root = createRoot(document.body.firstElementChild!);
  await act(async () =>
    root.render(
      <DoorSheet
        door={{ door, enter: async () => ({ result: 'done', words: '' }), removal: cell<string | null>() }}
        part={part ?? undefined}
        turn={vi.fn()}
        back={null}
        invite={null}
        goOn={vi.fn()}
        leave={vi.fn()}
        alone={false}
        brings={false}
      />,
    ),
  );
  return door;
};
const field = (name: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!;
const type = (name: string, value: string) =>
  act(async () => {
    const one = field(name);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(one), 'value')!.set!.call(one, value);
    one.dispatchEvent(new Event(one.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
const close = () => act(async () => root.unmount());

// "5 3 1994" became "53 19 94" under the hand of a new person, and the sign-up refused it.
it('reads a birth date typed with or without its zeros, and lets it be taken back', async () => {
  await show(about('a@example.com'));
  const born = async (keys: string): Promise<string> => {
    await type('born', '');
    for (const key of keys) await type('born', field('born').value + key);
    return field('born').value;
  };
  for (const [keys, reads] of [
    ['5 3 1994', '05 03 1994'],
    ['531994', '05 03 1994'],
    ['05 03 1994', '05 03 1994'],
    ['05031994', '05 03 1994'],
    ['1 1 1994', '01 01 1994'],
    ['5 12 1994', '05 12 1994'],
    ['24121990', '24 12 1990'],
    ['5.12.1994', '05 12 1994'],
    ['14/03/1994', '14 03 1994'],
  ] as const)
    expect([keys, await born(keys)]).toEqual([keys, reads]);
  await type('born', '1994-03-05');
  expect(field('born').value).toBe('1994-03-05');
  await type('born', '5 3 1994');
  expect(field('born').value).toBe('05 03 1994');
  while (field('born').value) {
    const was = field('born').value;
    await type('born', was.slice(0, -1));
    expect(field('born').value.length).toBeLessThan(was.length);
  }
});

// Catches: a press beside the form or Escape halfway through "About you", and all seven answers were gone.
it('keeps the answers of somebody who closed the form, but never their password, and never for another address', async () => {
  await show(about('a@example.com'));
  await type('legal name', 'TEST Person');
  await type('nationality', 'DE');
  await type('password', 'TEST-secret-password');
  await close();
  await show(about('a@example.com'));
  expect([field('legal name').value, field('nationality').value, field('country').value]).toEqual(['TEST Person', 'DE', 'ID']);
  expect(field('password').value).toBe('');
  expect(JSON.stringify(typed)).not.toContain('TEST-secret-password');
  await close();
  await show(about('b@example.com'));
  expect([field('legal name').value, field('nationality').value]).toEqual(['', '']);
});

// Catches: an address typed under "Sign in" had to be typed again under "Create an account", or stood there for the next person after they were in.
it('takes the address along from signing in to a new account, and forgets it once they are in', async () => {
  const name: Door = { at: 'name', invite: null, back: null };
  await show(name, null);
  await type('username', 'a@example.com');
  await close();
  const door = await show(name);
  expect(field('username').value).toBe('a@example.com');
  await act(async () => door.set({ is: 'known', value: { at: 'in', new: true, back: null }, at: 1 }));
  expect(typed).toEqual({ name: '', about: null });
});

// Catches: a device that a freeze signed out and that asks to sign in without a word of why, or tells whoever holds it whose account it was.
it('says first that the account was frozen, and nothing about whose it is', async () => {
  await show({ at: 'name', invite: null, back: null, ended: 'freeze' }, null);
  const words = document.body.textContent;
  expect(words).toContain('You’re signed out here');
  expect(words).toContain('Freezing the account signed out every device. Sign in to continue.');
  expect(words).not.toMatch(/[$@]/);
  expect(field('username').value).toBe('');
});

// Catches: an iPhone whose keyboard went away at "Send code", so that the code's field stood there without one (Safari on iOS 26).
it('leaves the hand in the field when the address is sent', async () => {
  await show({ at: 'name', invite: null, back: null });
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  document.querySelector('button[type="submit"]')!.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
});

// Catches: a new password an iPhone kept under no name, after it asked for one in a window over the page somebody had just come to.
it('says whose the new password is, to the phone that keeps it', async () => {
  await show(about('a@example.com'));
  const who = field('username') as HTMLInputElement;
  expect([who.value, who.autocomplete, who.readOnly]).toEqual(['a@example.com', 'username', true]);
  expect(who.compareDocumentPosition(field('password')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
