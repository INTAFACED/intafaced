// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TEST data only. Security's review dialogs: "Add passkey" says in plain words what happens next and what to
// press, and no review dialog shows the account's internal id, which means nothing to a person.
const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const { api, none } = vi.hoisted(() => ({
  none: () => null,
  api: {
    canWrite: () => true,
    query: () => Promise.resolve({ ok: true, data: [] }),
    mutate: () => Promise.resolve({ ok: true, data: null }),
    call(this: { query: () => unknown; mutate: () => unknown }, record: { kind: string }) {
      return record.kind === 'query' ? this.query() : this.mutate();
    },
  },
}));
vi.mock('../session', () => ({ useSession: () => ({ userId: USER, api, clear: () => undefined }) }));
// The room's other cards load their own data; this test is about the review dialogs alone.
vi.mock('./StaffAccess', () => ({ StaffAccessLink: none }));
vi.mock('./IdentitySessions', () => ({ IdentitySessions: none }));
vi.mock('./ApiKeyRecords', () => ({ ApiKeyRecords: none }));
vi.mock('./ChangePassword', () => ({ ChangePassword: none }));
vi.mock('./Authenticator', () => ({ Authenticator: none }));
vi.mock('./PasskeyNames', () => ({ PasskeyNames: none }));
vi.mock('./SigninMethods', () => ({ SigninMethods: none }));
vi.mock('./RecoveryKeys', () => ({ RecoveryKeys: none }));
vi.mock('./AntiPhishing', () => ({ AntiPhishing: none }));
vi.mock('./SecurityChecklist', () => ({ SecurityChecklist: none }));
vi.mock('./Devices', () => ({ Devices: none }));
vi.mock('./SessionLimits', () => ({ SessionLimits: none }));
vi.mock('./CloseAccount', () => ({ CloseAccount: none }));
vi.mock('./FreezeAccount', () => ({ FreezeAccount: none }));
vi.mock('./CompromiseDeviceReview', () => ({ CompromiseDeviceReview: none }));
vi.mock('./CompromisedEntry', () => ({ CompromisedEntry: none }));
vi.mock('./SecurityLock', () => ({ SecurityLock: none }));
vi.mock('./MfaResetWaiting', () => ({ MfaResetWaiting: none }));
vi.mock('./TrustedDevices', () => ({ TrustedDevices: none }));
vi.mock('./VerifyEmail', () => ({ VerifyEmail: none }));

import { Security } from './Security';
import { securityKey } from './security-journal';

// TEST data only. A "Sign out everywhere" whose answer never arrived must not switch the button off for good.
// Signing out everywhere again ends the same sessions, so the safety action stays usable after an unknown answer.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
const button = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].find((each) => each.textContent?.trim() === name) ?? null;
async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Security />));
  await settle();
}
function unmount() {
  act(() => root?.unmount());
  root = null;
  host.remove();
}
async function signOutEverywhere() {
  await act(async () => button(host, 'Sign out everywhere')!.click());
  await act(async () => button(host.querySelector('dialog')!, 'Sign out everywhere')!.click());
  await settle();
}
const tooMany = { ok: false, reason: 'refused', status: 429, code: 'gateway.rate_limited', message: 'Too many requests' };

beforeEach(async () => {
  localStorage.clear();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
  });
  await mount();
});
afterEach(() => {
  vi.restoreAllMocks();
  unmount();
});

describe('Security: Sign out everywhere after an answer that never arrived (#13305)', () => {
  it('keeps the button usable after a reload, says repeating is safe, and a later success clears the record', async () => {
    const refuse = vi.spyOn(api, 'mutate').mockResolvedValue(tooMany as never);
    await signOutEverywhere();
    refuse.mockRestore();
    expect(localStorage.getItem(securityKey(USER))).toContain('"kind":"logout"');

    unmount();
    await mount();
    const again = button(host, 'Sign out everywhere')!;
    expect(again.disabled).toBe(false);
    const unknown = host.querySelector('[data-testid="security__unknown"]')!;
    expect(unknown.textContent).toContain('Global sign-out');
    expect(unknown.textContent).not.toContain('Do not repeat this action');
    expect(unknown.textContent).toContain('Signing out everywhere again is safe');

    const done = vi.spyOn(api, 'mutate').mockResolvedValue({ ok: true, data: { revoked: 2 } } as never);
    await signOutEverywhere();
    expect(done).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(securityKey(USER))).toBeNull();
  });
});
