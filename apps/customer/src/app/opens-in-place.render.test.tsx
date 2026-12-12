// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    rest: () => new Promise(() => undefined),
    plain: () => new Promise(() => undefined),
    canWrite: () => false,
  };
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

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
}

describe('a deleted address opens its target in place (beta blueprint, issue 15059)', () => {
  for (const [path, title] of [
    ['/platform', 'Home · INTAFACED'],
    ['/uc/trade', 'Display · INTAFACED'],
    ['/cannot-sign-in', 'Password recovery · INTAFACED'],
    ['/recover-account', 'Password recovery · INTAFACED'],
    ['/status/confirm', 'Platform status · INTAFACED'],
    ['/status/manage', 'Platform status · INTAFACED'],
    ['/status/unsubscribe', 'Platform status · INTAFACED'],
    ['/uc/safe/staff-access', 'Security · INTAFACED'],
    ['/help/mule-policy', 'Help centre · INTAFACED'],
    ['/help/official-channels', 'Help centre · INTAFACED'],
    ['/developers/hosts', 'Developers · INTAFACED'],
    ['/developers/downloads', 'Developers · INTAFACED'],
    ['/developers/permissions', 'Developers · INTAFACED'],
    ['/developers/idempotency', 'Developers · INTAFACED'],
    ['/developers/changelog', 'Developers · INTAFACED'],
    ['/developers/changelog/upcoming', 'Developers · INTAFACED'],
  ] as const) {
    // Catches: App redirecting a deleted address or drawing its old room instead of its target in place; App's routing is not typed against the room table and no other test renders these addresses.
    it(`${path} draws ${title} and keeps ${path} in the bar`, async () => {
      await open(path);
      await vi.waitFor(() => expect(document.title).toBe(title), { timeout: 60_000 });
      expect(location.pathname).toBe(path);
      expect(host.querySelector('.team-desk, [data-testid="team-desk-console"]')).toBeNull();
    }, 90_000);
  }
  for (const [path, heading] of [
    ['/status/confirm?token=abc', 'Confirm status updates'],
    ['/status/unsubscribe?token=abc', 'Stop status updates'],
    ['/status/manage', 'This link doesn’t work'],
  ] as const) {
    // Catches: a folded status link opening Platform status without its part, or with focus left at the top of the page, so the reader of the emailed link never sees what it was for.
    it(`${path} opens Platform status at its part, focus on "${heading}"`, async () => {
      await open(path);
      await vi.waitFor(() => expect(document.activeElement?.textContent).toBe(heading), { timeout: 60_000 });
      expect(document.activeElement?.closest('[data-room="status"]')).not.toBeNull();
    }, 90_000);
  }
  // Catches: Security opened from the staff-access address without its part, or with focus left at the top, so the customer never sees who looked at their account.
  it('/uc/safe/staff-access opens Security at Staff access, focus on its heading', async () => {
    await open('/uc/safe/staff-access');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Staff access'), { timeout: 60_000 });
    expect(document.activeElement?.closest('[data-testid="staff-access"]')).not.toBeNull();
    expect(location.pathname).toBe('/uc/safe/staff-access');
  }, 90_000);
  for (const [path, heading, part] of [
    ['/help/mule-policy', 'Money mule policy', 'mule-policy'],
    ['/help/official-channels', 'Official channels', 'official-channels'],
  ] as const) {
    // Catches: a folded help address opening Help without its article, or with focus left at the top, so the reader never sees the policy or channel list the link was for.
    it(`${path} opens Help at ${heading}, focus on its heading`, async () => {
      await open(path);
      await vi.waitFor(() => expect(document.activeElement?.textContent).toBe(heading), { timeout: 60_000 });
      expect(document.activeElement?.closest(`[data-testid="${part}"]`)?.closest('[data-room="help"]')).not.toBeNull();
      expect(location.pathname).toBe(path);
    }, 90_000);
  }
  // Catches: the base-addresses address opening Developers without its hosts table, or with focus left at the top, so a developer never sees the hosts the link was for.
  it('/developers/hosts opens Developers at Base addresses, focus on its heading', async () => {
    await open('/developers/hosts');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Base addresses'), { timeout: 60_000 });
    expect(document.activeElement?.closest('[data-testid="developers-hosts"]')?.closest('[data-testid="developers-home"]')).not.toBeNull();
    expect(location.pathname).toBe('/developers/hosts');
  }, 90_000);
  // Catches: the data-downloads address opening Developers without its datasets part, or with focus left at the top, so a trader never sees the files the link was for.
  it('/developers/downloads opens Developers at Data downloads, focus on its heading', async () => {
    await open('/developers/downloads');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Data downloads'), { timeout: 60_000 });
    expect(
      document.activeElement?.closest('[data-testid="data-downloads-room"]')?.closest('[data-testid="developers-home"]'),
    ).not.toBeNull();
    expect(location.pathname).toBe('/developers/downloads');
  }, 90_000);
  for (const [path, heading, part] of [
    ['/developers/permissions', 'Permissions', 'developers-permissions'],
    ['/developers/idempotency', 'Idempotency', 'developers-idempotency'],
    ['/developers/changelog', 'Changelog', 'developers-changelog'],
    ['/developers/changelog/upcoming', 'Upcoming breaking changes', 'developers-upcoming'],
  ] as const) {
    // Catches: a folded API reference address (a refusal's docs link, an emailed link) opening Developers without its part, or with focus left at the top, so a developer never sees the table or rules the link was for.
    it(`${path} opens Developers at ${heading}, focus on its heading`, async () => {
      await open(path);
      await vi.waitFor(() => expect(document.activeElement?.textContent).toBe(heading), { timeout: 60_000 });
      expect(document.activeElement?.closest(`[data-testid="${part}"]`)?.closest('[data-testid="developers-home"]')).not.toBeNull();
      expect(location.pathname).toBe(path);
    }, 90_000);
  }
});
