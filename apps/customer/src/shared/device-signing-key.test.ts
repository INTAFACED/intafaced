import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hybridKeyFingerprint } from '@intafaced/contracts/device-signature';
import { makeHybridKey } from './hybrid-key';
import { deviceApprovalFor, nameDeviceKey, saveDeviceKey } from './device-signing-key';
import { signWithdrawToken } from './step-up-device';

const KEY_ID = '0b6f2c1e-3d4a-4f5b-8c6d-7e8f9a0b1c2d';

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
  vi.stubGlobal('indexedDB', memoryIndexedDb());
});
afterEach(() => vi.unstubAllGlobals());

it('a key whose add reply was lost signs nothing until it has the name identity holds, and then a step-up and a withdrawal token', async () => {
  const made = await makeHybridKey({ preferWebCrypto: false });
  const fingerprint = await hybridKeyFingerprint(made.publicKey);
  await saveDeviceKey({ fingerprint, keyId: null, publicKey: made.publicKey, signer: made.signer });
  const request = { keyId: KEY_ID, challengeId: KEY_ID, scope: 'identity.step_up.recovery_key_change', payloadHash: 'ab'.repeat(32) };
  expect(await deviceApprovalFor(request)).toBeNull();

  await nameDeviceKey(fingerprint, KEY_ID);
  expect((await deviceApprovalFor(request))?.keyId).toBe(KEY_ID);

  const call = vi.fn().mockResolvedValue({ ok: true, data: { required: true, keyId: KEY_ID, challengeId: KEY_ID } });
  expect(await signWithdrawToken({ call })).toMatchObject({ keyId: KEY_ID, challengeId: KEY_ID, signature: { alg: made.publicKey.alg } });
  call.mockResolvedValue({ ok: true, data: { required: false } });
  expect(await signWithdrawToken({ call })).toBeNull();
});
