// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The merchant portal's rooms render in `.pay-room`, on the kit's roles, never in the older wrapper (`.if-business`), which
// the look gate lists as off the kit; and no style of Pay's reads an old token name there.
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

/**
 * The old token names: the `--color-*`, `--font-sans`, `--text-14/15/18` and `--spacing-*` names, and the `--if-*` names
 * for colour, text size, line height, font and radius. The `--if-space-*` steps and layout sizes stay.
 */
const OLD_NAME =
  /--(?:color-[a-z0-9-]+|font-sans|text-1[458]|spacing-[a-z0-9-]+|if-(?:text|leading|font|r|fg|bg|line|lime|up|down|warn|error|panel|field|hover|raised|focus|accent|grid|overlay|popover|menu|tooltip|scrim|base|ma|alloc|vol|on|pill)(?:-[a-z0-9-]+)?)(?![a-z0-9-])/g;

/** Pay's sheets that reach the merchant portal, read from apps/customer, where the app's tests run. */
const SHEETS = [
  'src/features/pay/pay.css',
  'src/features/pay/portal/portal.css',
  'src/features/pay/portal/chrome/chrome.css',
  'src/features/pay/portal/home-layout/home-layout.css',
  'src/features/pay/portal/payments/payments.css',
  'src/features/pay/portal/settings/account/account.css',
];

describe('the merchant portal renders on the kit, outside the older wrapper', () => {
  for (const path of ['/pay/merchant', '/pay/onboarding', '/pay/settings/profile']) {
    it(`${path} draws in .pay-room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, '.pay-room');
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  // Person-to-person is on the desk's kit (#13989): its own frame, never the portal's.
  it('person-to-person draws in .desk-room, never .pay-room', async () => {
    const main = await open('/p2p', '.desk-room');
    expect(main.querySelector('.pay-room, .if-business')).toBeNull();
  }, 90_000);

  for (const sheet of SHEETS)
    it(`${sheet} reads no old token name`, () => {
      const names = readFileSync(sheet, 'utf8').match(OLD_NAME) ?? [];
      expect(names).toEqual([]);
    });
});
