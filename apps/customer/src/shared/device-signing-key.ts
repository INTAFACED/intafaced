import { deviceApprovalMessage, type DeviceApproval, type HybridPublicKey } from '@intafaced/contracts/device-signature';
import { signHybrid, type HybridSigner } from './hybrid-key';

export type StoredDeviceKey = {
  readonly fingerprint: string;
  readonly keyId: string | null;
  readonly publicKey: HybridPublicKey;
  readonly signer: HybridSigner;
};

const DB = 'intafaced.device-signing-key';
const STORE = 'keys';

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'fingerprint' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDeviceKey(key: StoredDeviceKey): Promise<boolean> {
  return (await run('readwrite', (store) => store.put(key))) !== null;
}

async function deviceKeyByFingerprint(fingerprint: string): Promise<StoredDeviceKey | null> {
  return ((await run('readonly', (store) => store.get(fingerprint))) as StoredDeviceKey | undefined | null) ?? null;
}

export async function nameDeviceKey(fingerprint: string, keyId: string): Promise<void> {
  const key = await deviceKeyByFingerprint(fingerprint);
  if (key && key.keyId !== keyId) await saveDeviceKey({ ...key, keyId });
}

export async function deviceKeyById(keyId: string): Promise<StoredDeviceKey | null> {
  const all = ((await run('readonly', (store) => store.getAll())) as StoredDeviceKey[] | null) ?? [];
  return all.find((key) => key.keyId?.toLowerCase() === keyId.toLowerCase()) ?? null;
}

export async function holdsDeviceKey(): Promise<boolean> {
  return Boolean(((await run('readonly', (store) => store.getAll())) as StoredDeviceKey[] | null)?.length);
}

export async function deviceApprovalFor(input: {
  keyId: string;
  challengeId: string;
  scope: string;
  payloadHash: string;
}): Promise<DeviceApproval | null> {
  const key = await deviceKeyById(input.keyId);
  if (!key) return null;
  return { keyId: input.keyId, signature: await signHybrid(key.signer, deviceApprovalMessage(input)) };
}
