// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../session';
import { FreezeAccount } from './FreezeAccount';

const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const SINCE = '2026-12-05T08:26:00.000Z';
const calls: string[] = [];
const state = { ended: false, compromised: false, secondsLeft: 0, refusal: null as string | null };
const api = {
  canWrite: () => true,
  call(record: { path: string }) {
    calls.push(record.path);
    if (state.ended)
      return Promise.resolve({
        ok: false,
        reason: 'unauthorized',
        status: 401,
        code: 'auth.session_invalid',
        message: 'session ended',
      });
    if (record.path === 'auth.selfFreezeStatus' && state.compromised)
      return Promise.resolve({ ok: true, data: { frozen: true, reason: 'compromise', since: SINCE } });
    if (record.path === 'selfFreezeManage.ask')
      return Promise.resolve({
        ok: true,
        data: {
          ask: {
            askedAt: SINCE,
            availableAt: SINCE,
            secondsLeft: state.secondsLeft,
            told: { emails: ['p***@example.com', 's***@example.com'], sms: null },
          },
        },
      });
    if (record.path === 'selfFreezeManage.lift' && state.refusal)
      return Promise.resolve({ ok: false, reason: 'refused', status: 412, code: state.refusal, message: state.refusal });
    if (record.path === 'selfFreezeManage.lift')
      return Promise.resolve({ ok: true, data: { frozen: false, changed: true, liftedAt: SINCE } });
    if (record.path === 'auth.selfFreezeStatus') return Promise.resolve({ ok: true, data: { frozen: false, reason: null, since: null } });
    if (record.path === 'auth.selfFreeze') {
      state.ended = true;
      return Promise.resolve({ ok: true, data: { frozen: true, reason: 'compromise', since: SINCE, changed: true } });
    }
    return Promise.resolve({ ok: false, reason: 'error', message: 'not in this test' });
  },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });

async function show() {
  calls.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: USER, api }}>
        <FreezeAccount />
      </TestSessionProvider>,
    ),
  );
  await settle();
}
beforeEach(() => {
  Object.assign(state, { ended: false, compromised: false, secondsLeft: 0, refusal: null });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Freeze your account: the confirmation', () => {
  it('shows "You froze this account" from the freeze answer and reads nothing more on the ended session', async () => {
    await show();
    expect(host.querySelector('h2')?.textContent).toBe('Freeze your account');
    const password = host.querySelector<HTMLInputElement>('input[name="freeze-password"]')!;
    password.value = 'TEST-password';
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();

    expect(calls).toEqual(['auth.selfFreezeStatus', 'auth.selfFreeze']);
    const card = host.querySelector('[data-testid="security__card"]')!;
    expect(card.querySelector('h2')?.textContent).toBe('You froze this account');
    expect(card.querySelector('[role="status"]')?.textContent).toBe('Your account is frozen. You will be signed out.');
    expect(card.textContent).toContain('(Someone else may have access)');
    expect(host.querySelector('[data-testid="failure"]')).toBeNull();
  });
});

// Catches: the reactivate button on a compromise freeze skipping the ask, or not saying a new password is needed; both render fine without it.
describe('Reactivate after a compromise', () => {
  const press = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="freeze__lift"]')!.click());
    await settle();
  };
  beforeEach(() => {
    state.compromised = true;
  });

  it('asks first, names who was told and where to set a new password, and does not lift during the wait', async () => {
    state.secondsLeft = 3600;
    await show();
    await press();
    expect(calls).toEqual(['auth.selfFreezeStatus', 'selfFreezeManage.ask']);
    const asked = host.querySelector('[data-testid="freeze__lift-asked"]')!;
    expect(asked.textContent).toContain('We told p***@example.com, s***@example.com');
    expect(asked.querySelector('a')?.getAttribute('href')).toBe('/findPwd');
  });

  it('after the wait says the old password is not enough', async () => {
    state.refusal = 'identity.self_freeze_lift_new_password';
    await show();
    await press();
    expect(host.querySelector('[data-testid="freeze__lift-refusal"]')?.textContent).toContain('Set a new password first');
  });

  it('once lifted says every device was signed out and points to sign-in, reading nothing on the ended session', async () => {
    await show();
    await press();
    expect(calls).toEqual(['auth.selfFreezeStatus', 'selfFreezeManage.ask', 'selfFreezeManage.lift']);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Your account is active again.');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/login');
  });
});
