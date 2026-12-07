// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TEST data only. Each test chooses what identity's `factorStatus` answers.
const USER = '12345678-1234-4234-8234-123456789abc';
const world = vi.hoisted(() => ({ answer: (() => Promise.resolve({})) as () => Promise<unknown>, asked: [] as unknown[] }));
const api = {
  query: (...args: unknown[]) => {
    world.asked.push(args.slice(0, 3));
    return world.answer();
  },
  call: (record: { module: string; path: string }, input: unknown) => api.query(record.module, record.path, input),
};
vi.mock('../session/session', () => ({
  useSession: () => ({ userId: USER, api }),
}));

import { SecurityChecklist } from './SecurityChecklist';
import { factorStatus } from './security-checklist';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const none = { platform: 0, cross_device: 0, security_key: 0, unknown: 0 };
const floor = { floor: ['money_out', 'security_change'], policy: null };
const passwordOnly = {
  password: true,
  authenticator: { on: false, label: null },
  passkeys: { count: 0, kinds: none },
  recoveryCodesLeft: 0,
  secondStepRequired: floor,
  checklist: ['second_factor', 'passkey', 'authenticator', 'recovery_codes'].map((key) => ({ key, done: false })),
};

async function show(answer: unknown) {
  world.answer = () => Promise.resolve(answer);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<SecurityChecklist />));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.asked = [];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Security checklist', () => {
  it('a failed read is an error with a retry, never "off"', async () => {
    await show({ ok: false, reason: 'error', message: 'down' });
    expect(host.textContent).not.toContain('To do');
    expect(host.querySelector('button')).not.toBeNull();
  });
});

describe('factorStatus answer', () => {
  it('accepts the service shape and refuses a negative count or a policy it does not know', () => {
    expect(factorStatus.safeParse(passwordOnly).success).toBe(true);
    expect(factorStatus.safeParse({ ...passwordOnly, recoveryCodesLeft: -1 }).success).toBe(false);
    expect(factorStatus.safeParse({ ...passwordOnly, secondStepRequired: { ...floor, policy: ['sign_in'] } }).success).toBe(false);
  });
});
