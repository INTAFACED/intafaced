// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TEST data only. The person's own freeze ends this session too: the card says "You froze this account" from the
// freeze's own answer, and reads nothing more on the session the freeze just ended, since that read is refused and signs
// the page out before the confirmation is ever painted.
const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const SINCE = '2026-12-05T08:26:00.000Z';
const { api, calls, state } = vi.hoisted(() => {
  const calls: string[] = [];
  const state = { ended: false };
  return {
    calls,
    state,
    api: {
      canWrite: () => true,
      call(record: { path: string }) {
        calls.push(record.path);
        // Once the freeze has ended this session, every read on it is refused as signed out.
        if (state.ended)
          return Promise.resolve({
            ok: false,
            reason: 'unauthorized',
            status: 401,
            code: 'auth.session_invalid',
            message: 'session ended',
          });
        if (record.path === 'auth.selfFreezeStatus')
          return Promise.resolve({ ok: true, data: { frozen: false, reason: null, since: null } });
        if (record.path === 'auth.selfFreeze') {
          state.ended = true;
          return Promise.resolve({ ok: true, data: { frozen: true, reason: 'compromise', since: SINCE, changed: true } });
        }
        return Promise.resolve({ ok: false, reason: 'error', message: 'not in this test' });
      },
    },
  };
});
vi.mock('../session', () => ({ useSession: () => ({ userId: USER, api }), OwnerPasskey: () => null }));
vi.mock('../money', () => ({ StepUpInline: () => null }));

import { FreezeAccount } from './FreezeAccount';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });

beforeEach(async () => {
  calls.length = 0;
  state.ended = false;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<FreezeAccount />));
  await settle();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Freeze your account: the confirmation', () => {
  it('shows "You froze this account" from the freeze answer and reads nothing more on the ended session', async () => {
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
