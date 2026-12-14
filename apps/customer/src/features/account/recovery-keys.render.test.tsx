// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recoveryPublicKeyFingerprint } from '@intafaced/contracts/identity-recovery';
import { makeRecoveryKey, RECOVERY_KEY_PREFIX } from './recovery-keys';

const USER = '12345678-1234-4234-8234-123456789abc';
const KEY = '0b6f2c1e-3d4a-4f5b-8c6d-7e8f9a0b1c2d';
const FP = 'ab'.repeat(32);
const world = {
  list: null as unknown,
  mutate: [] as unknown[],
  asked: [] as Array<{ kind: string; procedure: string; input: unknown }>,
};
const api = {
  query: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'query', procedure, input });
    return Promise.resolve(world.list);
  },
  call: (record: { path: string; kind: 'query' | 'mutation' }, input: unknown) =>
    record.kind === 'query' ? api.query('identity', record.path, input) : api.mutate('identity', record.path, input),
  mutate: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'mutate', procedure, input });
    return Promise.resolve(world.mutate.shift());
  },
};
import { TestSessionProvider } from '../session';
import { RecoveryKeys } from './RecoveryKeys';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const empty = { heir: null, threshold: null, keys: [], activeKeys: 0, ready: false, missing: ['heir', 'threshold', 'keys'] };
const oneKey = {
  heir: { handle: 'sam_heir', active: true },
  threshold: 1,
  keys: [{ id: KEY, kind: 'key', label: 'Sister', fingerprint: FP, createdAt: '2026-10-24T10:00:00.000Z', revokedAt: null }],
  activeKeys: 1,
  ready: true,
  missing: [],
};

const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
async function settleUntil(done: () => boolean) {
  await vi.waitFor(
    async () => {
      await settle();
      expect(done()).toBe(true);
    },
    { timeout: 5000, interval: 5 },
  );
}
const shows = (text: string) => () => Boolean(host.textContent?.includes(text));
async function show(list: unknown) {
  world.list = { ok: true, data: list };
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: USER, api }}>
        <RecoveryKeys />
      </TestSessionProvider>,
    ),
  );
  await settle();
}
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const typeInto = (name: string, value: string) => {
  const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  input.value = value;
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.asked = [];
  world.mutate = [];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('recovery keys in Security', () => {
  it('making a key sends only its public half, asks for a confirmation when identity does, then shows the key once', async () => {
    await show(empty);
    world.mutate = [
      { ok: false, reason: 'refused', status: 412, code: 'identity.step_up_required', message: 'Confirm first' },
      { ok: true, data: { challengeId: '7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', totp: true, webauthn: null } },
      { ok: true, data: { stepUpApprovalId: 'approval-1' } },
      { ok: true, data: oneKey },
    ];
    typeInto('label', 'Sister');
    await act(async () => host.querySelector<HTMLFormElement>('form[aria-label="Make a recovery key"]')!.requestSubmit());
    await settleUntil(shows('Confirm to add this recovery key.'));
    const add = world.asked.find((a) => a.procedure === 'recovery.keys.add')!.input as Record<string, unknown>;
    expect(Object.keys(add).sort()).toEqual(['clientRequestId', 'kind', 'label', 'publicKey']);
    expect(Object.keys(add.publicKey as object).sort()).toEqual(['alg', 'mldsa', 'p256']);
    expect(Object.keys((add.publicKey as { p256: object }).p256).sort()).toEqual(['crv', 'kty', 'x', 'y']);
    expect(host.textContent).toContain('Confirm to add this recovery key.');
    typeInto('code', '123456');
    await act(async () => host.querySelector<HTMLFormElement>('form[aria-label="Confirm it is you"]')!.requestSubmit());
    await settleUntil(() => host.querySelector('textarea') !== null);
    const begin = world.asked.find((a) => a.procedure === 'stepUp.begin')!.input as { target: string; fields: Record<string, string> };
    expect(begin.target).toBe(await recoveryPublicKeyFingerprint(add.publicKey as never));
    expect(begin.fields).toEqual({ change: 'add', target: begin.target, clientRequestId: add.clientRequestId });
    const shown = host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(shown.value.startsWith(RECOVERY_KEY_PREFIX)).toBe(true);
    expect(host.textContent).toContain('Give this key to Sister');
    await act(async () => button('I have saved it')!.click());
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('a lost answer after the confirmation keeps the key on screen, since it may be live', async () => {
    await show(empty);
    world.mutate = [
      { ok: false, reason: 'refused', status: 412, code: 'identity.step_up_required', message: 'Confirm first' },
      { ok: true, data: { challengeId: '7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', totp: true, webauthn: null } },
      { ok: true, data: { stepUpApprovalId: 'approval-1' } },
      { ok: false, reason: 'error', status: 502, message: 'Bad gateway' },
    ];
    typeInto('label', 'Friend');
    await act(async () => host.querySelector<HTMLFormElement>('form[aria-label="Make a recovery key"]')!.requestSubmit());
    await settleUntil(shows('Confirm to add this recovery key.'));
    typeInto('code', '123456');
    await act(async () => host.querySelector<HTMLFormElement>('form[aria-label="Confirm it is you"]')!.requestSubmit());
    await settleUntil(shows('We could not tell whether this key was added.'));
    expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value.startsWith(RECOVERY_KEY_PREFIX)).toBe(true);
    expect(host.textContent).toContain('We could not tell whether this key was added.');
    expect(host.querySelector<HTMLButtonElement>('form[aria-label="Make a recovery key"] button')!.disabled).toBe(true);
  });

  it('refuses an unknown heir before asking for any confirmation', async () => {
    await show(oneKey);
    world.list = { ok: true, data: { found: false } };
    typeInto('heir', '@nobody_here');
    typeInto('threshold', '1');
    await act(async () => host.querySelector<HTMLFormElement>('form[aria-label="Who receives your balances"]')!.requestSubmit());
    await settle();
    expect(host.textContent).toContain('No active account has that handle.');
    expect(world.asked.some((a) => a.kind === 'mutate')).toBe(false);
  });
});

describe('recovery key helpers', () => {
  it('a made key carries its private half only in the text the holder keeps', async () => {
    const made = await makeRecoveryKey();
    expect(made.publicKey.alg).toBe('mldsa65+p256.v1');
    expect(made.fingerprint).toBe(await recoveryPublicKeyFingerprint(made.publicKey));
    expect(made.publicKey).not.toHaveProperty('d');
    expect(made.publicKey.p256).not.toHaveProperty('d');
    const inner = JSON.parse(atob(made.text.slice(RECOVERY_KEY_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/')));
    expect(Object.keys(inner).sort()).toEqual(['d', 's', 'x', 'y']);
  });
});
