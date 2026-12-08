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
import { securityCopy } from './security-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
// The passkey list answers at once; a few turns of the microtask queue let the room draw it.
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
const button = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].find((each) => each.textContent?.trim() === name) ?? null;

beforeEach(async () => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Security />));
  await settle();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Security: a refused change (#13312)', () => {
  it('shows the refusal code only as a labelled reference', async () => {
    // The browser gives the write its lock at once; the service refuses it.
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
    const add = button(host.querySelector('[data-testid="security__passkeys"]')!, 'Add passkey');
    expect(add).not.toBeNull();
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
      // Each names the button the person presses, in that language.
      expect(words.t('cancelled')).toContain(words.t('add'));
      expect(words.t('addBody')).toContain(words.t('add'));
      expect(words.t('cancelled') + words.t('addBody')).not.toMatch(
        /ceremony|current-account|proceso del navegador|procédure du navigateur/i,
      );
    }
  });
});
