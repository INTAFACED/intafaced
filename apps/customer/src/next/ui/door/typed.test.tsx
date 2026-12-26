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
  password: 'Take 12 characters or more.',
  minAge: null,
  invite: null,
});
const show = async (
  at: Door,
  /** Null: signing in. */ part: DoorPart | null = 'new',
  back: string | null = null,
): Promise<ReturnType<typeof cell<Door>>> => {
  const door = cell<Door>({ is: 'known', value: at, at: 0 });
  root = createRoot(document.body.firstElementChild!);
  await act(async () =>
    root.render(
      <DoorSheet
        door={{ door, enter: async () => ({ result: 'done', words: '' }), removal: cell<string | null>() }}
        part={part ?? undefined}
        turn={vi.fn()}
        back={back}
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

// Catches: Money pressed by somebody who only looks around, and a box that asks for their address without a word about what is behind it (27 Dec 2026).
it('says what waits behind it to whoever pressed for a room of their own, and nothing of the kind to anybody else', async () => {
  const told = async (back: string | null) => {
    await show({ at: 'name', invite: null, back: null }, null, back);
    const words = document.querySelector('.dr-head')!.textContent;
    await close();
    return words;
  };
  expect(await told('/money')).toContain('Sign in to see your money');
  expect(await told('/money/activity')).toContain('Sign in to see your activity');
  for (const other of [null, '/markets', '/trade/futures?symbol=BTC-PERP'])
    expect(await told(other)).toBe('Sign inWe send you a code. No password needed.');
});
