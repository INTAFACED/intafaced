// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '12345678-1234-4234-8234-123456789abc';
const SUB = '22222222-2222-4222-8222-222222222222';
const CHALLENGE = '33333333-3333-4333-8333-333333333333';
const APPROVAL = '44444444-4444-4444-8444-444444444444';

const world = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; kind: string; input: unknown }>,
  rows: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      label: 'Grid one',
      purpose: null,
      revoked: false,
      frozen: false,
      kind: 'standard',
      nickname: null,
      createdAt: '2026-10-10T09:41:00.000Z',
    },
  ],
}));

const api = {
  canWrite: () => true,
  query: (_module: string, path: string, input: unknown) => {
    world.calls.push({ path, kind: 'query', input });
    if (path === 'subAccounts.list') return Promise.resolve({ ok: true, data: world.rows });
    if (path === 'subAccounts.deleteCheck') return Promise.resolve({ ok: true, data: { blockers: [], balances: [] } });
    return Promise.resolve({ ok: false, reason: 'error', code: 'unmocked', message: path });
  },
  mutate: (_module: string, path: string, input: unknown) => {
    world.calls.push({ path, kind: 'mutation', input });
    if (path === 'stepUp.begin') return Promise.resolve({ ok: true, data: { challengeId: CHALLENGE, totp: true, webauthn: null } });
    if (path === 'stepUp.complete') return Promise.resolve({ ok: true, data: { stepUpApprovalId: APPROVAL } });
    if (path === 'subAccounts.delete') return Promise.resolve({ ok: true, data: { deleted: true, changed: true } });
    return Promise.resolve({ ok: false, reason: 'error', code: 'unmocked', message: path });
  },
  call: (record: { path: string; kind: 'query' | 'mutation' }, input: unknown) =>
    record.kind === 'query' ? api.query('identity', record.path, input) : api.mutate('identity', record.path, input),
};

vi.mock('../session', () => ({
  useSession: () => ({ userId: USER, api, actingSubAccount: null, useSubAccount: () => undefined }),
}));
vi.mock('../pay', () => ({ useIdentity: () => ({ status: 'idle' }) }));
vi.mock('./RankPerks', () => ({ RankPerks: () => null }));
vi.mock('./Membership', () => ({ Membership: () => null }));
vi.mock('./VerifyEmail', () => ({ VerifyEmail: () => null }));
vi.mock('./AccountStatus', () => ({ AccountStatus: () => null }));
vi.mock('../money', () => ({ EligibilityStatement: () => null }));
vi.mock('./SubaccountFeatures', () => ({ SubaccountFeatures: () => null }));
vi.mock('./SubaccountUse', () => ({ SubaccountUse: () => null }));

import { Account } from './Account';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/uc/account?at=details');
  host = document.createElement('div');
  document.body.append(host);
  world.calls = [];
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Account sub-account removal uses the step-up delete flow, never subAccounts.revoke', () => {
  it('renders no Review revoke button and deletes through deleteCheck, stepUp, and subAccounts.delete', async () => {
    root = createRoot(host);
    await act(async () => root!.render(<Account />));
    await flush();

    const row = host.querySelector('[data-testid="subaccounts__row"]');
    expect(row).not.toBeNull();
    const buttons = [...row!.querySelectorAll('button')];
    expect(
      buttons.some((b) => /review revoke/i.test(b.textContent ?? '') || /review revoke/i.test(b.getAttribute('aria-label') ?? '')),
    ).toBe(false);

    const openDelete = buttons.find((b) => b.getAttribute('aria-label') === `Delete this sub-account ${SUB}`);
    expect(openDelete).toBeDefined();
    await act(async () => {
      openDelete!.click();
    });
    await flush();

    expect(world.calls.some((c) => c.path === 'subAccounts.deleteCheck')).toBe(true);
    const input = row!.querySelector<HTMLInputElement>('input[name="delete-code"]');
    expect(input).not.toBeNull();
    input!.value = '123456';
    const form = input!.closest('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(world.calls.some((c) => c.path === 'stepUp.begin')).toBe(true);
    expect(world.calls.some((c) => c.path === 'stepUp.complete')).toBe(true);
    expect(world.calls.some((c) => c.path === 'subAccounts.delete')).toBe(true);
    expect(world.calls.some((c) => c.path === 'subAccounts.revoke')).toBe(false);
  });
});
