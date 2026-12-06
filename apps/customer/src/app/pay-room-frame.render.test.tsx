// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The merchant portal's rooms render in `.pay-room`, on the kit's roles, never in the older wrapper (`.if-business`), which
// the look gate lists as off the kit; and no style of Pay's reads an old token name there (#13992).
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

/** The look gate's own list of old token names (tooling/ci/look-gate/kit-set.mjs, OLD_NAMES), read from its source. */
const OLD_NAMES = /const OLD_NAMES =\s*'([^']+)'/.exec(readFileSync('../../tooling/ci/look-gate/kit-set.mjs', 'utf8'))?.[1] ?? '';

/** Pay's sheets that reach the merchant portal, read from apps/customer, where the app's tests run. */
const SHEETS = [
  'src/features/pay/pay.css',
  'src/features/pay/portal/portal.css',
  'src/features/pay/portal/chrome/chrome.css',
  'src/features/pay/portal/home-layout/home-layout.css',
  'src/features/pay/portal/payments/payments.css',
  'src/features/pay/portal/settings/account/account.css',
];

describe('the merchant portal renders on the kit, outside the older wrapper (#13992)', () => {
  for (const path of ['/pay/merchant', '/pay/onboarding', '/pay/settings/profile']) {
    it(`${path} draws in .pay-room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, '.pay-room');
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  it('person-to-person keeps its own wrapper until its move (#13989), never .pay-room', async () => {
    const main = await open('/p2p', '.if-business');
    expect(main.querySelector('.pay-room')).toBeNull();
  }, 90_000);

  for (const sheet of SHEETS)
    it(`${sheet} reads no old token name`, () => {
      expect(OLD_NAMES).not.toBe('');
      const names = readFileSync(sheet, 'utf8').match(new RegExp(OLD_NAMES, 'g')) ?? [];
      expect(names).toEqual([]);
    });
});
