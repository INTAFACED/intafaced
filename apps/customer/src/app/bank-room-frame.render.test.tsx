// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The personal banking rooms render in `.bank-room`, on the kit's roles, never in the old wrapper (`.legacy-room`), which
// the look gate lists as off the kit. Business banking is a kit room of its own (`.desk-room`), never a bank room.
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

describe('the personal banking rooms render outside the old wrapper (#13985)', () => {
  for (const path of ['/bank', '/bank/transfers', '/bank/statements', '/bank/analytics', '/bank/safety/scam', '/bank/cards/new']) {
    it(`${path} draws in .bank-room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, '.bank-room');
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  it('business banking draws in its own .desk-room, not in .bank-room', async () => {
    const main = await open('/bank/business', '.desk-room');
    expect(main.querySelector('.bank-room')).toBeNull();
  }, 90_000);

  it("the parked room's note takes its corner from the kit's control radius, not a 4px spacing step", () => {
    const rule = /\.room-blocker \{[^}]*\}/.exec(readFileSync('src/app/shell.css', 'utf8'))?.[0] ?? '';
    expect(rule).toMatch(/border-radius: var\(--lit-radius-[a-z]+\)/);
  });
});

describe('/bank/statements: the Month field wears the same label as its neighbours (#14034)', () => {
  it('Month, like Format, is an lt-field label over its box, with no kit Field label beside them', async () => {
    const main = await open('/bank/statements', '.bank-room input[type="month"]');
    const month = main.querySelector('input[type="month"]')!.closest('label');
    const format = main.querySelector('select')!.closest('label');
    expect(month?.className).toBe('lt-field');
    expect(month?.className).toBe(format?.className);
    expect(month?.querySelector(':scope > span')?.textContent).toBe('Month');
    expect(main.querySelector('.lit-field-control')).toBeNull();
  }, 90_000);
});
