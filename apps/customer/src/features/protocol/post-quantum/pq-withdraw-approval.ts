import { encodeAbiParameters, keccak256, parseUnits, toHex } from 'viem';

/**
 * How the Post-quantum account room asks the separate signing page to approve one withdrawal (J-wallet-27 #6), the way it
 * asks for an address (pq-address-approval.ts): by address only. The signing page shows what is sent, how much and to
 * where, works out the 32 bytes the account will check from those fields alone, and has one of the person's passkeys sign
 * them; the signature goes back to the app the same way (`signedReturnLink`).
 */
export interface PqWithdrawApproval {
  /** The post-quantum account (the contract) that will check the signature, and send. */
  readonly account: string;
  readonly chainId: number;
  /** Where it leaves from: the account's venue account (#6) or its HyperEVM side (#9); each signs its own action. */
  readonly from: PqWithdrawFrom;
  /** The waited withdrawal address it goes to. */
  readonly to: string;
  /** How much USDC, as a decimal: shown. */
  readonly amount: string;
  /** The same amount in the venue's 8-decimal wei: what is signed. */
  readonly amountWei: string;
  /** What is left of the day's limit before this one: shown, not signed. */
  readonly leftToday: string;
  /** True on a TEST network, where the amount is labelled TEST: shown, not signed. */
  readonly test: boolean;
  /** The account's next nonce: a signature is good once. */
  readonly nonce: string;
  /** When the signature stops counting, in chain seconds. */
  readonly deadline: string;
  /** The account's two keys, so the page can say which passkey signed and refuse any other. */
  readonly mainKey: string;
  readonly backupKey: string;
}

export type PqWithdrawFrom = 'venue' | 'evm';

const SIGN = 'sign.';
const MODE = 'withdraw';
const VISIT = /^[0-9a-f]{32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEY = /^0x[0-9a-f]{64}$/;
const WHOLE = /^(0|[1-9][0-9]{0,30})$/;
const USDC = /^(0|[1-9][0-9]{0,10})(\.[0-9]{1,8})?$/;
const WEI = /^[1-9][0-9]{0,19}$/;
/** Names what the signature approves; the account's own constants (PqAccount.WITHDRAW, PqAccount.WITHDRAW_FROM_EVM). */
const WITHDRAW: Record<PqWithdrawFrom, `0x${string}`> = {
  venue: keccak256(toHex('INTAFACED post-quantum account v1: withdraw')),
  evm: keccak256(toHex('INTAFACED post-quantum account v1: withdraw from HyperEVM')),
};
const FIELDS = [
  'account',
  'chainId',
  'from',
  'to',
  'amount',
  'amountWei',
  'leftToday',
  'test',
  'nonce',
  'deadline',
  'mainKey',
  'backupKey',
] as const;

const base64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) => atob(text.replace(/-/g, '+').replace(/_/g, '/'));

/** The venue's 8-decimal wei of a decimal USDC amount; null when it is not one. Strings and bigints only, never a number. */
export function weiOf(amount: string): bigint | null {
  return USDC.test(amount) ? parseUnits(amount, 8) : null;
}

/** The approval to send the signing page: the prepared fields, whether the network is a TEST one, and the two keys. */
export function withdrawApprovalFrom(
  prepared: Omit<PqWithdrawApproval, 'mainKey' | 'backupKey' | 'test'>,
  test: boolean,
  keys: Pick<PqWithdrawApproval, 'mainKey' | 'backupKey'>,
): PqWithdrawApproval {
  const { account, chainId, from, to, amount, amountWei, leftToday, nonce, deadline } = prepared;
  return {
    account,
    chainId,
    from,
    to,
    amount,
    amountWei,
    leftToday,
    test,
    nonce,
    deadline,
    mainKey: keys.mainKey,
    backupKey: keys.backupKey,
  };
}

/** The signing page's address for this approval, from the app's own page. */
export function withdrawApprovalLink(app: string, visit: string, approval: PqWithdrawApproval): string {
  const url = new URL(app);
  return `${url.protocol}//${SIGN}${url.host}/#${visit}.${MODE}.${base64url(JSON.stringify(approval))}`;
}

function isWithdrawApproval(value: unknown): value is PqWithdrawApproval {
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
    (a.from === 'venue' || a.from === 'evm') &&
    typeof a.to === 'string' &&
    ADDRESS.test(a.to) &&
    typeof a.amount === 'string' &&
    USDC.test(a.amount) &&
    typeof a.amountWei === 'string' &&
    WEI.test(a.amountWei) &&
    // What is shown is what is signed: the decimal and the wei are the same amount.
    weiOf(a.amount) === BigInt(a.amountWei) &&
    typeof a.leftToday === 'string' &&
    USDC.test(a.leftToday) &&
    typeof a.test === 'boolean' &&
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

/** The withdrawal the signing page was opened with, and its visit; null when the address holds none, or not a whole one. */
export function withdrawApprovalOf(signing: string): { visit: string; approval: PqWithdrawApproval } | null {
  const { host, hash } = new URL(signing);
  const [visit = '', mode, payload = ''] = hash.slice(1).split('.');
  if (!host.startsWith(SIGN) || !VISIT.test(visit) || mode !== MODE) return null;
  try {
    const approval: unknown = JSON.parse(fromBase64url(payload));
    return isWithdrawApproval(approval) ? { visit, approval } : null;
  } catch {
    return null;
  }
}

/**
 * The 32 bytes the account checks the signature over (PqAccount.withdrawDigest, or withdrawFromEvmDigest from the HyperEVM
 * side), from the approval's own fields.
 */
export function withdrawApprovalDigest(a: PqWithdrawApproval): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'bytes32' },
        { type: 'uint256' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint64' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [
        WITHDRAW[a.from],
        BigInt(a.chainId),
        a.account as `0x${string}`,
        a.to as `0x${string}`,
        BigInt(a.amountWei),
        BigInt(a.nonce),
        BigInt(a.deadline),
      ],
    ),
  );
}
