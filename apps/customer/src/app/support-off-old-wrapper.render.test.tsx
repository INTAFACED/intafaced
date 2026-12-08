// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Issue 13994: the Support room draws wholly on the desk's kit, yet rendered inside the old wrapper (`.legacy-room`), so
// the look gate listed /support, /support/new, /support/tickets and /support/chat as off the kit.
vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    rest: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  // One session object for every render: a fresh one each time would change what the rooms' reads key on.
  const session = {
    session: { userId: '11111111-1111-4111-8111-111111111111' },
    userId: '11111111-1111-4111-8111-111111111111',
    api,
    restoring: false,
    restoreFailed: false,
    retryRestore: () => undefined,
    commit: () => undefined,
    clear: () => undefined,
    logout: async () => ({ ok: true, data: { ok: true } }),
    retryLogout: async () => ({ ok: true, data: { ok: true } }),
    notice: null,
    subAccountWaiting: false,
    mode: 'Personal',
    profiles: { list: [], business: null, select: () => undefined },
    enterSubAccount: async () => ({ ok: false }),
    leaveSubAccount: async () => ({ ok: false }),
  };
  return { ...real, useSession: () => session as never, useApi: () => api as never };
});

import { App } from './App';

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
  host.remove();
});

async function open(path: string, drawn: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
  // The room's code is large: its first load in a cold test run takes a while.
  await vi.waitFor(() => expect(host.querySelector(`main ${drawn}`), host.querySelector('main')?.outerHTML.slice(0, 400)).not.toBeNull(), {
    timeout: 60_000,
  });
  return host.querySelector('main')!;
}

describe('the Support room renders outside the old wrapper (#13994)', () => {
  for (const path of ['/support', '/support/new', '/support/tickets', '/support/chat']) {
    it(`${path} draws in .support-room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, '.support-room');
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
      expect(main.querySelector('.support-room')?.closest('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  // No room renders in the old wrapper since #14327; the not-found page still does, so this check can see it.
  it('a page that is no room still renders in the old wrapper', async () => {
    const main = await open('/no-such-room', '.legacy-room');
    expect(main.querySelector('.support-room')).toBeNull();
  }, 90_000);
});
