// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../shared/lazy-room', async (real) => ({
  ...(await real<typeof import('../shared/lazy-room')>()),
  lazyRoom: () =>
    function StubRoutes({ path }: { path?: string }) {
      return <p data-testid="room">{path}</p>;
    },
}));

import { App } from './App';
import { features } from './feature-registry';
import { savePreferences } from '../shared/preferences';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  savePreferences({ language: 'en' });
  host.remove();
});

async function blockerOn(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          api: {
            query: () => new Promise(() => undefined),
            mutate: () => new Promise(() => undefined),
            call: () => new Promise(() => undefined),
            rest: () => new Promise(() => undefined),
            canWrite: () => false,
          },
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
  expect(host.querySelector('.room-loading')).toBeNull();
  return host.querySelector('main [data-room-blocker]');
}
const waitsForOf = (id: string) => features.find((feature) => feature.id === id)?.waitsFor;

describe('a blocked room names what it waits for', () => {
  it.each([
    ['/uc/withdraw/address', 'withdraw'],
  ])('%s names its row %s and its reason', async (path, id) => {
    const note = await blockerOn(path);
    expect(note?.getAttribute('data-room-blocker')).toBe(id);
    expect(note?.getAttribute('role')).toBe('note');
    expect(waitsForOf(id)).toBeTruthy();
    expect(note?.textContent).toBe(`Waits for: ${waitsForOf(id)}`);
  });
  it('a live room names none', async () => {
    expect(await blockerOn('/trade/buy')).toBeNull();
  });
  it('a blocked row with no customer words names none: its reason is for the team', async () => {
    expect(features.find((feature) => feature.id === 'deposit')?.waitsFor).toBeUndefined();
    expect(await blockerOn('/uc/recharge')).toBeNull();
  });
});

describe("a blocked room says what it waits for in the reader's language", () => {
  it.each([
    ['es', '/uc/withdraw/address', 'A la espera de: la conexión de los retiros en custodia'],
    ['fr', '/uc/withdraw/address', 'En attente de : la connexion des retraits en conservation'],
  ] as const)('%s reads %s whole in its language', async (language, path, text) => {
    savePreferences({ language });
    const note = await blockerOn(path);
    expect(note?.textContent).toBe(text);
  });
});
