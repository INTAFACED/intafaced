import { encodeAbiParameters, keccak256, parseUnits, toHex } from 'viem';

export interface PqWithdrawApproval {
  readonly account: string;
  readonly chainId: number;
  readonly from: PqWithdrawFrom;
  readonly to: string;
  readonly amount: string;
  readonly amountWei: string;
  readonly leftToday: string;
  readonly test: boolean;
  readonly nonce: string;
  readonly deadline: string;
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

export function weiOf(amount: string): bigint | null {
  return USDC.test(amount) ? parseUnits(amount, 8) : null;
}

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
