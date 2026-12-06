import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { POST_QUANTUM_PATH } from './signing-link';

/**
 * How the Post-quantum account room asks the separate signing page for one post-quantum approval, and gets the signature
 * back (J-wallet-27 #4): by address only, as the turn-on does (signing-link.ts). The room sends what is to be approved in
 * the address it opens; the signing page shows it decoded, recomputes the 32 bytes the account will check from those
 * fields alone, has one of the person's passkeys sign them, and goes back to the app with the signature and which passkey
 * signed. Nothing else leaves the signing page.
 */
export interface PqApproval {
  /** The post-quantum account (the contract) that will check the signature. */
  readonly account: string;
  readonly chainId: number;
  /** The trading key's address: the key itself never leaves the app's tab. */
  readonly key: string;
  /** The key's name on the venue, which carries its expiry: `<name> valid_until <ms>`. */
  readonly name: string;
  /** The account's next nonce: a signature is good once. */
  readonly nonce: string;
  /** When the signature stops counting, in chain seconds. */
  readonly deadline: string;
  /** The account's two keys, so the page can say which passkey signed and refuse any other. */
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
/** An SLH-DSA-SHA2-128s signature, 7,856 bytes, in hex. */
const SIGNATURE = /^[0-9a-f]{15712}$/;
/** Names what the signature approves; the account's own constant (PqAccount.APPROVE_TRADING_KEY). */
const APPROVE_TRADING_KEY = keccak256(toHex('INTAFACED post-quantum account v1: approve trading key'));

const base64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) => atob(text.replace(/-/g, '+').replace(/_/g, '/'));

/** The signing page's address for this approval, from the app's own page. */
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

/**
 * The approval to send the signing page, from the account's prepared fields and its two keys: those fields only. The
 * service's own digest stays behind: the signing page works the 32 bytes out itself from what it shows.
 */
export function approvalFrom(
  prepared: Omit<PqApproval, 'mainKey' | 'backupKey'>,
  keys: Pick<PqApproval, 'mainKey' | 'backupKey'>,
): PqApproval {
  const { account, chainId, key, name, nonce, deadline } = prepared;
  return { account, chainId, key, name, nonce, deadline, mainKey: keys.mainKey, backupKey: keys.backupKey };
}

/** The approval the signing page was opened with, and its visit; null when the address holds none, or not a whole one. */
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

/** The 32 bytes the account checks the signature over (PqAccount.approveTradingKeyDigest), from the approval's own fields. */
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

/** When the approved key stops working, from its name (milliseconds since 1970); null when the name carries none. */
export function expiryOf(name: string): number | null {
  const m = / valid_until (\d+)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/** Which of the account's passkeys a derived public key is; null when it is neither. */
export function signerOf(approval: Pick<PqApproval, 'mainKey' | 'backupKey'>, publicKey: string): PqSigner | null {
  return publicKey === approval.mainKey ? 'main' : publicKey === approval.backupKey ? 'backup' : null;
}

/** Where the signing page goes back to with the signature: the app it belongs to, never an address it was given. */
export function signedReturnLink(signing: string, visit: string, by: PqSigner, signature: string): string {
  const url = new URL(signing);
  return `${url.protocol}//${url.host.slice(SIGN.length)}${POST_QUANTUM_PATH}#${visit}.signed.${by}.${signature.replace(/^0x/, '')}`;
}

/** The signature the signing page came back with, only for the visit this tab started. */
export function signedBack(hash: string, visit: string | null): { by: PqSigner; signature: string } | null {
  const [back, mode, by, signature = ''] = hash.replace(/^#/, '').split('.');
  if (!visit || back !== visit || mode !== 'signed' || (by !== 'main' && by !== 'backup') || !SIGNATURE.test(signature)) return null;
  return { by, signature: `0x${signature}` };
}
