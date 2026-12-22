// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IDENTITY_MFA_RESET_STATUS } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { TestSessionProvider } from '../session';
import { Security } from './Security';
import { securityCopy } from './security-copy';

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
  [IDENTITY_MFA_RESET_STATUS.path]: { waiting: null },
  listSessions: { sessions: [seat('TEST-here', true), seat('TEST-other', false)], nextCursor: null },
};
const makeApi = (writable = true) => {
  let can = writable;
  let onMutate: () => Promise<unknown> = () => Promise.resolve({ ok: true, data: null });
  let calls = 0;
  return {
    setWritable(next: boolean) {
      can = next;
    },
    setMutate(fn: () => Promise<unknown>) {
      onMutate = fn;
    },
    mutateCalls: () => calls,
    resetMutate() {
      calls = 0;
      onMutate = () => Promise.resolve({ ok: true, data: null });
    },
    canWrite: () => can,
    query: (path?: string) =>
      Promise.resolve(
        path && path in reads ? { ok: true, data: reads[path] } : { ok: false, reason: 'error', message: 'not in this test' },
      ),
    mutate: () => {
      calls += 1;
      return onMutate();
    },
    call(this: { query: (path: string) => unknown; mutate: () => unknown }, record: { kind: string; path: string }) {
      return record.kind === 'query' ? this.query(record.path) : this.mutate();
    },
  };
};
const api = makeApi(true);
const sessionState: {
  userId: string | null;
  api: ReturnType<typeof makeApi>;
  session?: { userId: string; subAccountId?: string } | null;
  subAccountWaiting?: boolean;
  clear: () => void;
} = {
  userId: USER,
  api,
  session: { userId: USER },
  subAccountWaiting: false,
  clear: () => undefined,
};
const renderSecurity = () => (
  <TestSessionProvider value={{ ...sessionState }}>
    <Security />
  </TestSessionProvider>
);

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
  api.setWritable(true);
  api.resetMutate();
  sessionState.userId = USER;
  sessionState.api = api;
  sessionState.session = { userId: USER };
  sessionState.subAccountWaiting = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T09:00:00.000Z'));
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(renderSecurity()));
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
    api.setMutate(() =>
      Promise.resolve({
        ok: false,
        reason: 'refused',
        status: 409,
        code: 'auth.mfa_already_enrolled',
        message: 'MFA already enrolled',
      }),
    );
    await act(async () => button(host, 'Sign out everywhere')!.click());
    await act(async () => button(host.querySelector('dialog')!, 'Sign out everywhere')!.click());
    await settle();
    api.resetMutate();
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
  // Catches: the desktop desk losing a door into the account, "If something is wrong" leaving the top of its side pane, or a form standing open on the page.
  it('draws each pane with its own heading on desktop, and no form stands open on the page', () => {
    expect([...host.querySelectorAll('.ws-main h2')].map((each) => each.textContent)).toEqual([
      'Your checklist',
      'Sign-in methods',
      'Recovery',
      'Anti-phishing code',
      'Idle sign-out',
      'Your devices',
      'Trusted devices',
      'API keys and agents',
    ]);
    expect([...host.querySelectorAll('.ws-side h2')].map((each) => each.textContent)).toEqual([
      'If something is wrong',
      'Post-quantum account',
      'Security log',
    ]);
    expect(host.querySelector('form, input')).toBeNull();
  });
  // Catches: the phone losing a panel its drawing has, or "If something is wrong" leaving the top.
  it('keeps the phone page as drawn, each panel with its own heading', async () => {
    const wide = window.matchMedia.bind(window);
    const phone = vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const list = wide(query);
      Object.defineProperty(list, 'matches', { value: false });
      return list;
    });
    try {
      act(() => root?.unmount());
      root = createRoot(host);
      const mounted = root;
      await act(async () => mounted.render(renderSecurity()));
      await settle();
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
    } finally {
      phone.mockRestore();
    }
  });
});

describe('Security: setup sheet survives same-actor token refresh (#13868, #13501, #13029, #14276, project-state#4915)', () => {
  // Catches: routine background token refresh rotating SessionProvider api reference for the same userId and closing the open authenticator/passkey sheet or dropping the click in the 1-frame refresh gap; types, lint, and static-api render tests miss api identity rotation.
  it('keeps the authenticator setup sheet open across same-actor api rotation and closes on actor or sub-account change', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
    });
    const setUp = button(host, 'Set up');
    expect(setUp).not.toBeNull();
    await act(async () => setUp!.click());
    expect(button(host.querySelector('dialog')!, 'Start authenticator setup')).not.toBeNull();

    const api2 = makeApi(true);
    api.resetMutate();
    api2.setMutate(() =>
      Promise.resolve({
        ok: true,
        data: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/test', recoveryCodes: ['1111-2222'] },
      }),
    );
    api.setWritable(false);
    sessionState.api = api2;
    await act(async () => root!.render(renderSecurity()));
    await settle();

    const dialog = host.querySelector('dialog');
    expect(dialog, 'same-actor token refresh must not close the review sheet').not.toBeNull();
    const start = button(dialog!, 'Start authenticator setup');
    expect(start).not.toBeNull();
    await act(async () => start!.click());
    await settle();
    expect(api.mutateCalls()).toBe(0);
    expect(api2.mutateCalls()).toBe(1);

    await act(async () => host.querySelector<HTMLButtonElement>('dialog button[aria-label="Close dialog"]')!.click());
    expect(host.querySelector('dialog')).toBeNull();

    const api3 = makeApi(true);
    sessionState.api = api3;
    await act(async () => root!.render(renderSecurity()));
    await settle();
    api3.setWritable(false);
    await act(async () => button(host, 'Add passkey')!.click());
    const api4 = makeApi(true);
    sessionState.api = api4;
    await act(async () => root!.render(renderSecurity()));
    await settle();
    expect(
      button(host.querySelector('dialog')!, 'Add passkey'),
      'click during the 1-frame token rotation gap must still open the sheet once the refreshed api commits',
    ).not.toBeNull();

    sessionState.session = { userId: USER, subAccountId: '22222222-2222-4222-8222-222222222222' };
    await act(async () => root!.render(renderSecurity()));
    expect(host.querySelector('dialog'), 'sub-account switch must close the sheet').toBeNull();

    sessionState.session = { userId: USER };
    await act(async () => root!.render(renderSecurity()));
    await act(async () => button(host, 'Add passkey')!.click());
    expect(host.querySelector('dialog')).not.toBeNull();
    sessionState.subAccountWaiting = true;
    await act(async () => root!.render(renderSecurity()));
    expect(host.querySelector('dialog'), 'subAccountWaiting must close the sheet').toBeNull();

    sessionState.subAccountWaiting = false;
    await act(async () => root!.render(renderSecurity()));
    await act(async () => button(host, 'Add passkey')!.click());
    expect(host.querySelector('dialog')).not.toBeNull();
    sessionState.userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    sessionState.session = { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    await act(async () => root!.render(renderSecurity()));
    expect(host.querySelector('dialog'), 'userId switch must close the sheet').toBeNull();
  });
});

describe('Security: authenticator setup draws a QR code to scan (#15929)', () => {
  // Catches: the setup offering only a typed key and a text URI, so nobody can scan it (J-identity-04 #5).
  it('draws the setup URI as a QR code before the key is shown', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
    });
    const uri = 'otpauth://totp/INTAFACED:TEST?secret=JBSWY3DPEHPK3PXP&issuer=INTAFACED';
    api.setMutate(() => Promise.resolve({ ok: true, data: { secret: 'JBSWY3DPEHPK3PXP', uri, recoveryCodes: ['1111-2222'] } }));
    await act(async () => button(host, 'Set up')!.click());
    await act(async () => button(host.querySelector('dialog')!, 'Start authenticator setup')!.click());
    await settle();
    const qr = host.querySelector('[data-testid="security__setup-qr"]');
    expect(qr, 'the setup shows a QR code').not.toBeNull();
    expect(qr!.getAttribute('data-value')).toBe(uri);
    expect(qr!.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('QR code for your authenticator app');
    expect(qr!.querySelectorAll('rect').length, 'the code is drawn, not left blank').toBeGreaterThan(100);
    expect(qr!.closest('[data-security-sensitive="true"]')).not.toBeNull();
    expect(button(host, 'Show setup key')).not.toBeNull();
  });
});
