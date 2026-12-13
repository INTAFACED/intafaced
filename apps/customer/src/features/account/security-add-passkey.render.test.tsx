// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const { api, none } = vi.hoisted(() => {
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
  return {
    none: () => null,
    api: {
      canWrite: () => true,
      query: (path?: string) =>
        Promise.resolve(
          path && path in reads ? { ok: true, data: reads[path] } : { ok: false, reason: 'error', message: 'not in this test' },
        ),
      mutate: () => Promise.resolve({ ok: true, data: null }),
      call(this: { query: (path: string) => unknown; mutate: () => unknown }, record: { kind: string; path: string }) {
        return record.kind === 'query' ? this.query(record.path) : this.mutate();
      },
    },
  };
});
vi.mock('../session', () => ({ useSession: () => ({ userId: USER, api, clear: () => undefined }) }));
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
vi.mock('./SecurityLock', () => ({ SecurityLock: none }));
vi.mock('./MfaResetWaiting', () => ({ MfaResetWaiting: none }));
vi.mock('./TrustedDevices', () => ({ TrustedDevices: none }));
vi.mock('./VerifyEmail', () => ({ VerifyEmail: none }));

import { Security } from './Security';
import { securityCopy } from './security-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
const button = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].find((each) => each.textContent?.trim() === name) ?? null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T09:00:00.000Z'));
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Security />));
  await settle();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Security: a refused change (#13312)', () => {
  it('shows the refusal code only as a labelled reference', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
    });
    const refuse = vi.spyOn(api, 'mutate').mockResolvedValue({
      ok: false,
      reason: 'refused',
      status: 409,
      code: 'auth.mfa_already_enrolled',
      message: 'MFA already enrolled',
    } as never);
    await act(async () => button(host, 'Sign out everywhere')!.click());
    await act(async () => button(host.querySelector('dialog')!, 'Sign out everywhere')!.click());
    await settle();
    refuse.mockRestore();
    expect(host.querySelector('[data-testid="refusal-reference"]')?.textContent).toBe('Reference · auth.mfa_already_enrolled');
    expect(host.textContent!.split('auth.mfa_already_enrolled')).toHaveLength(2);
  });
});

describe('Security: the Add passkey dialog (#13099)', () => {
  it('says what happens next and what to press, in plain words, and never shows the account id', async () => {
    const row = [...host.querySelectorAll('li')].find((each) => each.textContent?.startsWith('Passkeys'));
    const add = row ? button(row, 'Add passkey') : null;
    expect(add, 'the old passkeys card is the drawn Passkeys row, its own button pressed, project-state decision PR #4839').not.toBeNull();
    await act(async () => add!.click());
    const dialog = host.querySelector('dialog');
    expect(dialog).not.toBeNull();
    const text = dialog!.textContent ?? '';
    expect(text).toContain(
      'Press Add passkey and your device asks you to confirm with your fingerprint, face, screen lock or security key. Once you confirm, the passkey is added to your account.',
    );
    expect(button(dialog!, 'Add passkey')).not.toBeNull();
    expect(text).not.toContain(USER);
    expect(text).not.toMatch(/ceremony|current-account check/i);
    expect(dialog!.querySelector('dl')).toBeNull();
  });

  it('shows no account id in the sign-out-everywhere review either', async () => {
    await act(async () => button(host, 'Sign out everywhere')!.click());
    const dialog = host.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).not.toContain(USER);
  });

  it('a cancelled passkey prompt says nothing changed and what to press, in every written language', () => {
    expect(securityCopy.forLocale('en').t('cancelled')).toBe(
      'Adding the passkey was cancelled, so nothing changed on your account. Press Add passkey to try again.',
    );
    for (const locale of ['en', 'es', 'fr'] as const) {
      const words = securityCopy.forLocale(locale);
      expect(words.languageFor('cancelled')).toBe(locale);
      expect(words.languageFor('addBody')).toBe(locale);
      expect(words.t('cancelled')).toContain(words.t('add'));
      expect(words.t('addBody')).toContain(words.t('add'));
      expect(words.t('cancelled') + words.t('addBody')).not.toMatch(
        /ceremony|current-account|proceso del navegador|procédure du navigateur/i,
      );
    }
  });
});
describe('Security is the drawn page (#15403, #15626)', () => {
  // Catches: Security going back to a stack of open forms, losing a panel the drawing has, or "If something is wrong" leaving the top.
  it('draws each panel with its own heading, and no form stands open on the page', () => {
    expect([...host.querySelectorAll('h2')].map((each) => each.textContent)).toEqual([
      'If something is wrong',
      'Your checklist',
      'Sign-in methods',
      'Your devices',
      'Recovery',
      'Anti-phishing code',
      'Idle sign-out',
      'Post-quantum account',
      'Security log',
    ]);
    expect(host.querySelector('form, input')).toBeNull();
  });
});
