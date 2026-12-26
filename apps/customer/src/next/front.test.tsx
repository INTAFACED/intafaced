// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProductProps } from './base/house';
import { still } from './base/known';
import type { Plug } from './plug';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const born = vi.hoisted(() => ({ desk: 0 }));
vi.mock('./ui/desk', async () => {
  const { useState } = await import('react');
  return {
    default: ({ at, under, leave }: ProductProps) => {
      const [n] = useState(() => (born.desk += 1));
      return (
        <main data-desk={n} data-market={at?.market} data-under={String(!!under)}>
          <button onClick={() => leave?.({ room: 'door' })}>Sign in</button>
          <button onClick={() => leave?.({ room: 'money' })}>Money</button>
          <button onClick={() => leave?.({ room: 'activity' })}>Activity</button>
        </main>
      );
    },
  };
});
vi.mock('./ui/glass', () => ({
  default: ({ leave, at }: ProductProps) => (
    <main data-home={at?.room}>
      <button onClick={() => leave?.({ room: 'door' })}>Sign in</button>
      <button onClick={() => leave?.({ room: 'money' })}>Money</button>
      <button onClick={() => leave?.({ room: 'activity' })}>Activity</button>
    </main>
  ),
}));
vi.mock('./ui/door', () => ({
  default: ({
    goOn,
    leave,
    back,
    turn,
  }: {
    goOn(at: { at: 'in'; back?: string }): void;
    leave(): void;
    back: string | null;
    turn(part: string): void;
  }) => (
    <form data-door={back}>
      <button type="button" onClick={() => turn('new')}>
        Create an account
      </button>
      <button type="button" onClick={() => goOn({ at: 'in', ...(back ? { back } : {}) })}>
        Go on
      </button>
      <button type="button" onClick={leave}>
        Close
      </button>
    </form>
  ),
}));

const DESK = '/trade/futures?symbol=ETH-PERP';
const plug = partial<Plug>({
  mode: 'practice',
  who: still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 }),
  markets: still({ is: 'known', value: [], at: 0 }),
  quotes: still({ is: 'known', value: {}, at: 0 }),
});
let root: Root;
const settled = () => act(async () => vi.dynamicImportSettled());
const press = async (words: string): Promise<void> => {
  const all = [...document.querySelectorAll('button')].filter((b) => b.textContent === words && !b.closest('[inert]'));
  await act(async () => all.at(-1)!.click());
  await settled();
};
const stands = () => document.querySelector<HTMLElement>('main[data-desk]');
async function open(href: string): Promise<void> {
  history.replaceState(null, '', href);
  const { Front } = await import('./front');
  await act(async () => root.render(<Front plug={plug} door={{} as Parameters<typeof Front>[0]['door']} />));
  await settled();
}
beforeEach(() => {
  born.desk = 0;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

// Catches: Home behind the form for somebody who pressed "Sign in" on the desk, a desk that begins anew afterwards, and one that takes keys meanwhile.
it.each(['Go on', 'Close'])('signing in from the desk keeps that desk behind the form, and "%s" leads back to it', async (way) => {
  await open(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
  await press('Sign in');
  expect(location.pathname).toBe('/login');
  expect(document.querySelector<HTMLElement>('[data-door]')?.dataset.door).toBe(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'true' });
  expect(document.querySelector('[data-home]')).toBeNull();
  await press(way);
  expect(location.pathname + location.search).toBe(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
});

// Catches: a reload at the form that puts Home behind it, and Home's own form that suddenly stands over the desk.
it('the address of the form says which room stands behind it', async () => {
  await open(`/login?${new URLSearchParams({ redirect: DESK }).toString()}`);
  expect(stands()?.dataset).toMatchObject({ market: 'ETH-PERP', under: 'true' });
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await open('/home');
  await press('Sign in');
  expect(document.querySelector('[data-home]')).not.toBeNull();
  expect(stands()).toBeNull();
});

// Catches: Money or Activity pressed while signed out, and Home for whoever then signed in or made an account; and a desk that gives way to Home
// behind the form, because the form's address now names another room.
it.each([
  ['/home', 'Money', '/money'],
  ['/home', 'Activity', '/money/activity'],
  [DESK, 'Money', '/money'],
])('from %s the press on %s leads there after signing in, also with a new account', async (from, room, there) => {
  for (const ways of [['Go on'], ['Create an account', 'Go on']]) {
    await open(from);
    await press(room);
    const under = () => (from === DESK ? stands()?.dataset['under'] : String(!!document.querySelector('[data-home]')));
    expect(under()).toBe('true');
    for (const way of ways) {
      expect(document.querySelector<HTMLElement>('[data-door]')?.dataset['door']).toBe(there);
      expect(under()).toBe('true');
      await press(way);
    }
    expect(location.pathname).toBe(there);
    expect(document.querySelector<HTMLElement>('[data-home]')?.dataset['home']).toBe(room.toLowerCase());
    await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')!);
  }
});

it.each(['/home', DESK])('who closes the form is still on %s', async (from) => {
  await open(from);
  await press('Money');
  await press('Close');
  expect(location.pathname + location.search).toBe(from);
  if (from === DESK) expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
  else expect(document.querySelector<HTMLElement>('[data-home]')?.dataset['home']).toBe('home');
});
