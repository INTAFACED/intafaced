// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';
import { StepUpConfirm } from './StepUpConfirm';

const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const id = (text: string) => btoa(text).replace(/=+$/, '');
const server = { on: false, confirm: 'ok' as 'ok' | 'lost', sent: [] as string[] };
const known: Record<string, (input: never) => unknown> = {
  'identity.factorStatus': () => ({ ok: true, data: { authenticator: { on: server.on }, passkeys: { count: 0 } } }),
  'identity.webauthn.registerOptions': () => ({
    ok: true,
    data: {
      challenge: id('challenge'),
      rp: { name: 'TEST' },
      user: { id: id(USER), name: 'a', displayName: 'a' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    },
  }),
  'identity.totp.enrol': () => ({
    ok: true,
    data: { secret: 'TESTSECRETTESTSECRET', uri: 'otpauth://totp/TEST?secret=TESTSECRETTESTSECRET', recoveryCodes: ['TEST1-CODE1'] },
  }),
  'identity.totp.confirm': (input: { code: string }) => {
    if (input.code === '000000')
      return { ok: false, reason: 'unauthorized', status: 401, code: 'auth.mfa_invalid', message: 'auth.mfa_invalid' };
    server.on = true;
    return server.confirm === 'ok' ? { ok: true, data: { ok: true } } : { ok: false, reason: 'uncertain', message: 'TEST lost' };
  },
  'identity.stepUp.begin': () => ({ ok: true, data: { challengeId: USER, totp: true, webauthn: null } }),
  'identity.stepUp.complete': () => ({ ok: true, data: { stepUpApprovalId: 'approval-1' } }),
};
const api = {
  canWrite: () => true,
  call: async (record: { name: string }, input: never) => {
    server.sent.push(record.name);
    return known[record.name]?.(input) ?? { ok: false, reason: 'error', message: `unread ${record.name}` };
  },
};
const words = { why: 'why', code: 'Code', codeHint: 'hint', codeShort: 'short', noFactor: 'You have none.' };
const onApproved = vi.fn();
let root: ReturnType<typeof createRoot>;
const says = () => document.body.textContent ?? '';
const buttons = () => [...document.querySelectorAll('button')];
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 50; turn++) await Promise.resolve();
  });
async function press(name: string) {
  const button = buttons().find((each) => each.textContent === name);
  if (!button || button.disabled) throw new Error(`no live button ${name}: ${says()}`);
  await act(async () => button.click());
  await settle();
}
async function type(name: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!input) throw new Error(`no field ${name}: ${says()}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-20T00:00:00.000Z'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(server, { on: false, confirm: 'ok', sent: [] });
  onApproved.mockReset();
  localStorage.clear();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}) },
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ session: null, userId: USER, api }}>
        <StepUpConfirm request={() => ({}) as never} words={words} disabled={false} onApproved={onApproved} />
      </TestSessionProvider>,
    ),
  );
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Catches: a person whose browser can't make a passkey left with no way to go on, or going on before their recovery codes were kept; types can't see which keys the prompt draws or in what order it moves.
it('with no second factor, an authenticator app is set up in the prompt and the same confirmation goes on', async () => {
  await press('Use an authenticator app');
  expect(document.querySelector('[data-testid="add-authenticator-qr"]')).not.toBeNull();

  await type('add-authenticator-code', '000000');
  await press('Confirm authenticator');
  expect(says()).toContain('That code didn’t match.');
  expect(says()).not.toContain('auth.mfa_invalid');
  expect(says()).not.toContain('TEST1-CODE1');

  await type('add-authenticator-code', '123456');
  await press('Confirm authenticator');
  expect(says()).toContain('TEST1-CODE1');
  expect(says()).toContain('wait for a new one in your app');
  expect(buttons().find((each) => each.textContent === 'I saved them')?.disabled).toBe(true);
  const scrolled: { text: string | null; live: boolean }[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    const button = this.querySelector('button');
    scrolled.push({ text: button?.textContent ?? null, live: button?.disabled === false });
  };
  await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(scrolled, 'the way on is brought into view once it is live').toEqual([{ text: 'I saved them', live: true }]);
  await press('I saved them');
  expect(localStorage.length).toBe(0);
  expect(onApproved).not.toHaveBeenCalled();

  await type('step-up-code', '654321');
  await press('Confirm');
  expect(onApproved).toHaveBeenCalledExactlyOnceWith('approval-1');
});

// Catches: a lost answer to the confirmation hiding the recovery codes of an authenticator that may be on, which locks the person out.
it('when the answer to the authenticator code is lost, the recovery codes still show', async () => {
  server.confirm = 'lost';
  await press('Use an authenticator app');
  await type('add-authenticator-code', '123456');
  await press('Confirm authenticator');
  expect(says()).toContain('We couldn’t tell whether your authenticator app was turned on.');
  expect(says()).toContain('TEST1-CODE1');
});

// Catches: the passkey failure naming a leftover "local device credential" instead of what to do next.
it('a passkey the device could not make says what to do next', async () => {
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create: vi.fn().mockRejectedValue(new Error('no')) } });
  await press('Add passkey');
  expect(document.querySelector('[data-testid="failure"]')?.textContent).toBe(
    'Your device couldn’t make the passkey, so nothing was added to your account. Press Add passkey to try again, or use an authenticator app instead.',
  );
  expect(server.sent).not.toContain('identity.webauthn.registerVerify');
});
