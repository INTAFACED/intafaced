// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';
import { Security } from './Security';
import { securityKey } from './security-journal';

const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const seat = (id: string, isCurrent: boolean) => ({
  id,
  familyId: id,
  isCurrent,
  createdAt: '2026-12-12T08:00:00.000Z',
  lastUsedAt: '2026-12-12T09:00:00.000Z',
  device: null,
  userAgent: null,
  ip: null,
  country: null,
  revoked: false,
});
const reads: Record<string, unknown> = {
  'webauthn.list': [],
  factorStatus: {
    password: true,
    authenticator: { on: false, label: null },
    passkeys: { count: 0, kinds: { platform: 0, cross_device: 0, security_key: 0, unknown: 0 } },
    recoveryCodesLeft: 0,
    secondStepRequired: { floor: ['money_out'], policy: null },
    checklist: [],
  },
  'profile.antiPhishing.get': { code: null, updatedAt: null },
  signinMethods: {
    password: true,
    emailCode: { on: false, address: null, proved: false },
    passkeys: 0,
    wallets: [],
    providers: [],
    phone: null,
  },
  listPasskeys: { passkeys: [], maxPerAccount: 10, secondStep: false },
  'totpManage.status': { enabled: false, label: null, enrolledAt: null, recoveryCodesLeft: 0 },
  listSessions: { sessions: [seat('TEST-here', true), seat('TEST-other', false)], nextCursor: null },
};
let nextMutate: () => Promise<unknown> = () => Promise.resolve({ ok: true, data: null });
let mutateCalls = 0;
const api = {
  canWrite: () => true,
  query: (path?: string) =>
    Promise.resolve(path && path in reads ? { ok: true, data: reads[path] } : { ok: false, reason: 'error', message: 'not in this test' }),
  mutate: () => {
    mutateCalls += 1;
    return nextMutate();
  },
  call(this: { query: (path: string) => unknown; mutate: () => unknown }, record: { kind: string; path: string }) {
    return record.kind === 'query' ? this.query(record.path) : this.mutate();
  },
};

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
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: USER, api, clear: () => undefined }}>
        <Security />
      </TestSessionProvider>,
    ),
  );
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
  nextMutate = () => Promise.resolve({ ok: true, data: null });
  mutateCalls = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T09:00:00.000Z'));
  localStorage.clear();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
  });
  await mount();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  unmount();
});

describe('Security: Sign out everywhere after an answer that never arrived (#13305)', () => {
  it('keeps the button usable after a reload, says repeating is safe, and a later success clears the record', async () => {
    nextMutate = () => Promise.resolve(tooMany);
    await signOutEverywhere();
    nextMutate = () => Promise.resolve({ ok: true, data: null });
    expect(localStorage.getItem(securityKey(USER))).toContain('"kind":"logout"');

    unmount();
    await mount();
    const again = button(host, 'Sign out everywhere')!;
    expect(again.disabled).toBe(false);
    const unknown = host.querySelector('[data-testid="security__unknown"]')!;
    expect(unknown.textContent).toContain('Global sign-out');
    expect(unknown.textContent).not.toContain('Do not repeat this action');
    expect(unknown.textContent).toContain('Signing out everywhere again is safe');

    mutateCalls = 0;
    nextMutate = () => Promise.resolve({ ok: true, data: { revoked: 2 } });
    await signOutEverywhere();
    expect(mutateCalls).toBe(1);
    expect(localStorage.getItem(securityKey(USER))).toBeNull();
  });
});
