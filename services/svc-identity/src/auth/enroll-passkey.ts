import type { PasskeyAlgorithm } from './webauthn.js';

export type StoredPasskey = {
  credentialId: string;
  publicKey: string;
  counter: number;
  transports?: string[];
  createdAt: string;
  label?: string;
  kind?: PasskeyKind;
  purposes?: string[];
  alg?: PasskeyAlgorithm;
};

export type PasskeyKind = 'platform' | 'cross_device' | 'security_key' | 'unknown';

export function passkeyKind(transports: readonly string[] | undefined): PasskeyKind {
  const t = new Set(transports ?? []);
  if (t.has('hybrid')) return 'cross_device';
  if (t.has('internal')) return 'platform';
  if (t.size > 0 && [...t].every((x) => x === 'usb' || x === 'nfc' || x === 'ble')) return 'security_key';
  return 'unknown';
}
