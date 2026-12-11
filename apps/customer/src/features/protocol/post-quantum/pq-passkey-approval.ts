import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { z } from 'zod';

/**
 * How the Post-quantum account room asks the separate signing page to approve removing one of the account's two passkeys
 * (J-wallet-27 #8), the way it asks for a withdrawal address (pq-address-approval.ts): by address only. The signing page
 * shows which passkey goes, works out the 32 bytes the account will check from those fields alone, and has the OTHER
 * passkey sign them; the signature goes back to the app the same way (`signedReturnLink`).
 */
export interface PqPasskeyApproval {
  /** The post-quantum account (the contract) that will check the signature. */
  readonly account: string;
  readonly chainId: number;
  /** Which passkey is removed: the other one signs. */
  readonly remove: 'main' | 'backup';
  /** The removed passkey's post-quantum public key, as the account holds it. */
  readonly key: string;
  /** The account's next nonce: a signature is good once. */
  readonly nonce: string;
  /** When the signature stops counting, in chain seconds. */
  readonly deadline: string;
  /** The account's two keys, so the page can say which passkey signed and refuse any other. */
  readonly mainKey: string;
  readonly backupKey: string;
}

const SIGN = 'sign.';
const MODE = 'passkey';
const VISIT = /^[0-9a-f]{32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEY = /^0x[0-9a-f]{64}$/;
const WHOLE = /^(0|[1-9][0-9]{0,30})$/;
/** Names what the signature approves; the account's own constant (PqAccount.REMOVE_PASSKEY). */
const REMOVE_PASSKEY = keccak256(toHex('INTAFACED post-quantum account v1: remove passkey'));
const FIELDS = ['account', 'chainId', 'remove', 'key', 'nonce', 'deadline', 'mainKey', 'backupKey'] as const;

const base64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) => atob(text.replace(/-/g, '+').replace(/_/g, '/'));

/** The approval to send the signing page: the prepared fields and the account's two keys, nothing else. */
export function passkeyApprovalFrom(
  prepared: Omit<PqPasskeyApproval, 'mainKey' | 'backupKey'>,
  keys: Pick<PqPasskeyApproval, 'mainKey' | 'backupKey'>,
): PqPasskeyApproval {
  const { account, chainId, remove, key, nonce, deadline } = prepared;
  return { account, chainId, remove, key, nonce, deadline, mainKey: keys.mainKey, backupKey: keys.backupKey };
}

/** The signing page's address for this approval, from the app's own page. */
export function passkeyApprovalLink(app: string, visit: string, approval: PqPasskeyApproval): string {
  const url = new URL(app);
  return `${url.protocol}//${SIGN}${url.host}/#${visit}.${MODE}.${base64url(JSON.stringify(approval))}`;
}

function isPasskeyApproval(value: unknown): value is PqPasskeyApproval {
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
    (a.remove === 'main' || a.remove === 'backup') &&
    typeof a.key === 'string' &&
    KEY.test(a.key) &&
    typeof a.nonce === 'string' &&
    WHOLE.test(a.nonce) &&
    typeof a.deadline === 'string' &&
    WHOLE.test(a.deadline) &&
    typeof a.mainKey === 'string' &&
    KEY.test(a.mainKey) &&
    typeof a.backupKey === 'string' &&
    KEY.test(a.backupKey) &&
    // The key removed is the account's own, in the place named.
    a.key === (a.remove === 'main' ? a.mainKey : a.backupKey)
  );
}

/** The approval the signing page was opened with, and its visit; null when the address holds none, or not a whole one. */
export function passkeyApprovalOf(signing: string): { visit: string; approval: PqPasskeyApproval } | null {
  const { host, hash } = new URL(signing);
  const [visit = '', mode, payload = ''] = hash.slice(1).split('.');
  if (!host.startsWith(SIGN) || !VISIT.test(visit) || mode !== MODE) return null;
  try {
    const approval: unknown = JSON.parse(fromBase64url(payload));
    return isPasskeyApproval(approval) ? { visit, approval } : null;
  } catch {
    return null;
  }
}

/** The 32 bytes the account checks the signature over (PqAccount.removePasskeyDigest), from the approval's own fields. */
export function passkeyApprovalDigest(a: PqPasskeyApproval): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'bytes32' },
        { type: 'uint256' },
        { type: 'address' },
        { type: 'bytes32' },
        { type: 'bool' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [
        REMOVE_PASSKEY,
        BigInt(a.chainId),
        a.account as `0x${string}`,
        a.key as `0x${string}`,
        a.remove === 'backup',
        BigInt(a.nonce),
        BigInt(a.deadline),
      ],
    ),
  );
}

/**
 * The round trip to the signing page for one removal: what was asked, and the visit it belongs to. Only public values:
 * kept in this tab's sessionStorage until the page that comes back has used it, whatever the answer.
 */
const TRIP_KEY = 'intafaced.pq-passkey-trip';
const tripSchema = z.object({
  visit: z.string().regex(VISIT),
  userId: z.string(),
  account: z.string(),
  remove: z.enum(['main', 'backup']),
  deadline: z.string(),
});
type PasskeyTrip = z.infer<typeof tripSchema>;

export function readPasskeyTrip(): PasskeyTrip | null {
  try {
    const parsed = tripSchema.safeParse(JSON.parse(sessionStorage.getItem(TRIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const keepPasskeyTrip = (trip: PasskeyTrip) => sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
export const dropPasskeyTrip = () => sessionStorage.removeItem(TRIP_KEY);
