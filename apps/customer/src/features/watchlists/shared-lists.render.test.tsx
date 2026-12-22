// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { TestSessionProvider } from '../session';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import { createList, useWatchlists } from './index';

type Value = ReturnType<typeof createList>;
let account: { version: number; value: Value };
let writes: (() => void)[];
let hold: boolean;
const answer = () => ({ namespace: WATCHLISTS_NAMESPACE, ...structuredClone(account) });
const api = {
  call: async (procedure: unknown, input: { value: Value; ifVersion: number }) => {
    if (procedure === IDENTITY_PREFERENCES_GET) return { ok: true, data: answer() };
    if (hold) await new Promise<void>((done) => writes.push(done));
    if (input.ifVersion !== account.version) return { ok: false, message: 'preferences.version_conflict' };
    account = { version: account.version + 1, value: input.value };
    return { ok: true, data: { outcome: 'stored', ...answer() } };
  },
};

const widgets: Record<string, ReturnType<typeof useWatchlists>> = {};
function Widget({ name }: { name: string }) {
  const lists = useWatchlists();
  widgets[name] = lists;
  return <p id={name}>{lists.value.map((list) => list.name).join(',')}</p>;
}

let host: HTMLDivElement;
let root: Root;
const seen = (name: string) => host.querySelector(`#${name}`)?.textContent;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T01:00:00Z') });
  account = { version: 1, value: createList([], 'Majors') };
  writes = [];
  hold = false;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: 'trader' }}>
        <Widget name="left" />
        <Widget name="right" />
      </TestSessionProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a list lost because two widgets each saved their own copy of the lists; each copy is valid by itself.
it('a list made in one widget is in every other widget at once, and the next edit from there keeps both', async () => {
  expect([seen('left'), seen('right')]).toEqual(['Majors', 'Majors']);
  await act(async () => void (await widgets.left!.commit((latest) => createList(latest, 'Scalps'))));
  expect([seen('left'), seen('right')]).toEqual(['Majors,Scalps', 'Majors,Scalps']);
  await act(async () => void (await widgets.right!.commit((latest) => createList(latest, 'Memes'))));
  expect([seen('left'), seen('right')]).toEqual(['Majors,Scalps,Memes', 'Majors,Scalps,Memes']);
  expect(account.value.map((list) => list.name)).toEqual(['Majors', 'Scalps', 'Memes']);
});

// Catches: a trader adding the same market twice, because the first press shows nothing until the server answers.
it('an edit shows before the account answers', async () => {
  hold = true;
  let saved: Promise<unknown> = Promise.resolve();
  await act(async () => {
    saved = widgets.left!.commit((latest) => createList(latest, 'Scalps'));
  });
  expect(seen('left')).toBe('Majors,Scalps');
  expect(account.version).toBe(1);
  await act(async () => {
    writes.forEach((done) => done());
    await saved;
  });
  expect(account.version).toBe(2);
});

// Catches: an edit made on a laptop overwritten from the desktop, which still held the older lists; each version is valid.
it('coming back to the window shows what another computer changed', async () => {
  account = { version: 2, value: createList(account.value, 'From the laptop') };
  vi.setSystemTime(Date.parse('2026-12-22T01:01:00Z'));
  await act(async () => void window.dispatchEvent(new Event('focus')));
  expect([seen('left'), seen('right')]).toEqual(['Majors,From the laptop', 'Majors,From the laptop']);
});
