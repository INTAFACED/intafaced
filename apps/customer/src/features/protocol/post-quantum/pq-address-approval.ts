import { encodeAbiParameters, keccak256, toHex } from 'viem';

/**
 * How the Post-quantum account room asks the separate signing page to approve adding, or cancelling, a withdrawal address
 * (J-wallet-27 #5), the way it asks for a trading key's approval (pq-approval.ts): by address only. The signing page shows
 * the action decoded, works out the 32 bytes the account will check from those fields alone, and has one of the person's
 * passkeys sign them; the signature goes back to the app the same way (`signedReturnLink`).
 */
export interface PqAddressApproval {
  /** The post-quantum account (the contract) that will check the signature. */
  readonly account: string;
  readonly chainId: number;
  readonly action: 'add' | 'cancel';
  /** The withdrawal address added or cancelled. */
  readonly to: string;
  /** How long a new address waits on this account before it is usable, in seconds: shown, not signed. */
  readonly delaySeconds: string;
  /** The account's next nonce: a signature is good once. */
  readonly nonce: string;
  /** When the signature stops counting, in chain seconds. */
  readonly deadline: string;
  /** The account's two keys, so the page can say which passkey signed and refuse any other. */
  readonly mainKey: string;
  readonly backupKey: string;
}

const SIGN = 'sign.';
const MODE = 'address';
const VISIT = /^[0-9a-f]{32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEY = /^0x[0-9a-f]{64}$/;
const WHOLE = /^(0|[1-9][0-9]{0,30})$/;
/** Names what the signature approves; the account's own constants (PqAccount.ADD_ / CANCEL_WITHDRAWAL_ADDRESS). */
const ACTION = {
  add: keccak256(toHex('INTAFACED post-quantum account v1: add withdrawal address')),
  cancel: keccak256(toHex('INTAFACED post-quantum account v1: cancel withdrawal address')),
} as const;
const FIELDS = ['account', 'chainId', 'action', 'to', 'delaySeconds', 'nonce', 'deadline', 'mainKey', 'backupKey'] as const;

const base64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) => atob(text.replace(/-/g, '+').replace(/_/g, '/'));

/** The approval to send the signing page: the prepared fields and the account's two keys, nothing else. */
export function addressApprovalFrom(
  prepared: Omit<PqAddressApproval, 'mainKey' | 'backupKey'>,
  keys: Pick<PqAddressApproval, 'mainKey' | 'backupKey'>,
): PqAddressApproval {
  const { account, chainId, action, to, delaySeconds, nonce, deadline } = prepared;
  return { account, chainId, action, to, delaySeconds, nonce, deadline, mainKey: keys.mainKey, backupKey: keys.backupKey };
}

/** The signing page's address for this approval, from the app's own page. */
export function addressApprovalLink(app: string, visit: string, approval: PqAddressApproval): string {
  const url = new URL(app);
  return `${url.protocol}//${SIGN}${url.host}/#${visit}.${MODE}.${base64url(JSON.stringify(approval))}`;
}

function isAddressApproval(value: unknown): value is PqAddressApproval {
  if (!value || typeof value !== 'object') return false;
  const a = value as Record<string, unknown>;
  return (
    Object.keys(a).length === FIELDS.length &&
    FIELDS.every((k) => k in a) &&
    typeof a.account === 'string' &&
    ADDRESS.test(a.account) &&
    typeof a.chainId === 'number' &&
    Number.isSafeInteger(a.chainId) &&
    a.chainId > 0 &&
    (a.action === 'add' || a.action === 'cancel') &&
    typeof a.to === 'string' &&
    ADDRESS.test(a.to) &&
    typeof a.delaySeconds === 'string' &&
    WHOLE.test(a.delaySeconds) &&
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

/** The approval the signing page was opened with, and its visit; null when the address holds none, or not a whole one. */
export function addressApprovalOf(signing: string): { visit: string; approval: PqAddressApproval } | null {
  const { host, hash } = new URL(signing);
  const [visit = '', mode, payload = ''] = hash.slice(1).split('.');
  if (!host.startsWith(SIGN) || !VISIT.test(visit) || mode !== MODE) return null;
  try {
    const approval: unknown = JSON.parse(fromBase64url(payload));
    return isAddressApproval(approval) ? { visit, approval } : null;
  } catch {
    return null;
  }
}

/** The 32 bytes the account checks the signature over (PqAccount.withdrawalAddressDigest), from the approval's own fields. */
export function addressApprovalDigest(a: PqAddressApproval): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
      [ACTION[a.action], BigInt(a.chainId), a.account as `0x${string}`, a.to as `0x${string}`, BigInt(a.nonce), BigInt(a.deadline)],
    ),
  );
}

/** 48 hours: the wait on any network a person uses. A shorter one is a TEST chain's, and is labelled so. */
export const LIVE_ADDRESS_DELAY_SECONDS = 48 * 60 * 60;
