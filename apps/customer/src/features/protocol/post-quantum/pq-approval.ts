import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { POST_QUANTUM_PATH } from './signing-link';

export interface PqApproval {
  readonly account: string;
  readonly chainId: number;
  readonly key: string;
  readonly name: string;
  readonly nonce: string;
  readonly deadline: string;
  readonly mainKey: string;
  readonly backupKey: string;
}

export type PqSigner = 'main' | 'backup';

const SIGN = 'sign.';
const VISIT = /^[0-9a-f]{32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEY = /^0x[0-9a-f]{64}$/;
const WHOLE = /^(0|[1-9][0-9]{0,30})$/;
const NAME = /^[a-z][a-z0-9-]{0,31} valid_until [1-9][0-9]{12}$/;
const SIGNATURE = /^[0-9a-f]{15712}$/;
const APPROVE_TRADING_KEY = keccak256(toHex('INTAFACED post-quantum account v1: approve trading key'));

const base64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) => atob(text.replace(/-/g, '+').replace(/_/g, '/'));

export function approvalLink(app: string, visit: string, approval: PqApproval): string {
  const url = new URL(app);
  return `${url.protocol}//${SIGN}${url.host}/#${visit}.approve.${base64url(JSON.stringify(approval))}`;
}

function isApproval(value: unknown): value is PqApproval {
  if (!value || typeof value !== 'object') return false;
  const a = value as Record<string, unknown>;
  const keys = ['account', 'chainId', 'key', 'name', 'nonce', 'deadline', 'mainKey', 'backupKey'];
  return (
    Object.keys(a).length === keys.length &&
    keys.every((k) => k in a) &&
    typeof a.account === 'string' &&
    ADDRESS.test(a.account) &&
    typeof a.chainId === 'number' &&
    Number.isSafeInteger(a.chainId) &&
    a.chainId > 0 &&
    typeof a.key === 'string' &&
    ADDRESS.test(a.key) &&
    typeof a.name === 'string' &&
    NAME.test(a.name) &&
    typeof a.nonce === 'string' &&
    WHOLE.test(a.nonce) &&
    typeof a.deadline === 'string' &&
    WHOLE.test(a.deadline) &&
    typeof a.mainKey === 'string' &&
    KEY.test(a.mainKey) &&
    typeof a.backupKey === 'string' &&
    KEY.test(a.backupKey)
  );
}

export function approvalFrom(
  prepared: Omit<PqApproval, 'mainKey' | 'backupKey'>,
  keys: Pick<PqApproval, 'mainKey' | 'backupKey'>,
): PqApproval {
  const { account, chainId, key, name, nonce, deadline } = prepared;
  return { account, chainId, key, name, nonce, deadline, mainKey: keys.mainKey, backupKey: keys.backupKey };
}

export function approvalOf(signing: string): { visit: string; approval: PqApproval } | null {
  const { host, hash } = new URL(signing);
  const [visit = '', mode, payload = ''] = hash.slice(1).split('.');
  if (!host.startsWith(SIGN) || !VISIT.test(visit) || mode !== 'approve') return null;
  try {
    const approval: unknown = JSON.parse(fromBase64url(payload));
    return isApproval(approval) ? { visit, approval } : null;
  } catch {
    return null;
  }
}

export function approvalDigest(a: PqApproval): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'bytes32' },
        { type: 'uint256' },
        { type: 'address' },
        { type: 'address' },
        { type: 'bytes32' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [
        APPROVE_TRADING_KEY,
        BigInt(a.chainId),
        a.account as `0x${string}`,
        a.key as `0x${string}`,
        keccak256(toHex(a.name)),
        BigInt(a.nonce),
        BigInt(a.deadline),
      ],
    ),
  );
}

export function expiryOf(name: string): number | null {
  const m = / valid_until (\d+)$/.exec(name);
  return m ? Number(m[1]) : null;
}

export function signerOf(approval: Pick<PqApproval, 'mainKey' | 'backupKey'>, publicKey: string): PqSigner | null {
  return publicKey === approval.mainKey ? 'main' : publicKey === approval.backupKey ? 'backup' : null;
}

export function signedReturnLink(signing: string, visit: string, by: PqSigner, signature: string): string {
  const url = new URL(signing);
  return `${url.protocol}//${url.host.slice(SIGN.length)}${POST_QUANTUM_PATH}#${visit}.signed.${by}.${signature.replace(/^0x/, '')}`;
}

export function signedBack(hash: string, visit: string | null): { by: PqSigner; signature: string } | null {
  const [back, mode, by, signature = ''] = hash.replace(/^#/, '').split('.');
  if (!visit || back !== visit || mode !== 'signed' || (by !== 'main' && by !== 'backup') || !SIGNATURE.test(signature)) return null;
  return { by, signature: `0x${signature}` };
}
