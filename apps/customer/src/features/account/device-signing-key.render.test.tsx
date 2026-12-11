// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hybridKeyFingerprint } from '@intafaced/contracts/device-signature';
import { makeHybridKey } from '../../shared/hybrid-key';
import { deviceApprovalFor, saveDeviceKey } from '../../shared/device-signing-key';

// TEST data only.
const KEY_ID = '0b6f2c1e-3d4a-4f5b-8c6d-7e8f9a0b1c2d';
const world = vi.hoisted(() => ({ view: null as unknown }));
vi.mock('../session', () => ({
  useSession: () => ({ userId: '12345678-1234-4234-8234-123456789abc', api: { call: () => Promise.resolve(world.view) } }),
}));

import { DeviceSigningKey } from './DeviceSigningKey';
import { signWithdrawToken } from '../../shared/step-up-device';

/** The part of IndexedDB the key store uses, over a Map. */
function memoryIndexedDb() {
  const rows = new Map<string, { fingerprint: string }>();
  const answer = (result: unknown) => {
    const request: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  };
  const store = {
    put: (row: { fingerprint: string }) => answer(rows.set(row.fingerprint, row) && row.fingerprint),
    get: (fingerprint: string) => answer(rows.get(fingerprint)),
    getAll: () => answer([...rows.values()]),
  };
  return { open: () => answer({ transaction: () => ({ objectStore: () => store }) }) };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', memoryIndexedDb());
});
afterEach(() => vi.unstubAllGlobals());

it('a key whose add reply was lost is named again from what identity holds, and signs a step-up and a withdrawal token', async () => {
  const made = await makeHybridKey({ preferWebCrypto: false });
  const fingerprint = await hybridKeyFingerprint(made.publicKey);
  await saveDeviceKey({ fingerprint, keyId: null, publicKey: made.publicKey, signer: made.signer });
  const request = { keyId: KEY_ID, challengeId: KEY_ID, scope: 'identity.step_up.recovery_key_change', payloadHash: 'ab'.repeat(32) };
  expect(await deviceApprovalFor(request)).toBeNull();

  const key = { id: KEY_ID, alg: made.publicKey.alg, fingerprint, createdAt: '2026-12-04T10:00:00.000Z' };
  world.view = { ok: true, data: { key, trustedDevice: true } };
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<DeviceSigningKey />));
  await vi.waitFor(() => expect(host.querySelector('[data-testid="device-key__state"]')).not.toBeNull());

  expect((await deviceApprovalFor(request))?.keyId).toBe(KEY_ID);
  await act(async () => root.unmount());

  const call = vi.fn().mockResolvedValue({ ok: true, data: { required: true, keyId: KEY_ID, challengeId: KEY_ID } });
  expect(await signWithdrawToken({ call })).toMatchObject({ keyId: KEY_ID, challengeId: KEY_ID, signature: { alg: made.publicKey.alg } });
  call.mockResolvedValue({ ok: true, data: { required: false } });
  expect(await signWithdrawToken({ call })).toBeNull();
});
