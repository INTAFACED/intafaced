/**
 * Whether a signature only takes something away: a permission, an order, a claim, or a key's say. Nobody's word counts for that, only what is signed. Such a
 * one may still be made when a person's share of paid signatures is used up. This is the whole list, at contracts we know. Whatever isn't on it is no way
 * out, and neither is one of these with anything beside it: every call is written anew from what was read in it, and has to be the same to the last letter.
 */
import { NETWORK } from '@intafaced/onchain-desk-contract';
import {
  ACCOUNTS_ABI,
  cancellationDigest,
  COMPOSABLE_ABI,
  POLLER_ABI,
  removeManyCall,
  REPEAT_ABI,
  SETTLEMENT_ABI,
  TOKEN_ABI,
} from '@intafaced/onchain-desk-contract/signed';
import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  isAddressEqual,
  isHex,
  parseTransaction,
  serializeTransaction,
  zeroAddress,
  type Abi,
  type Address,
  type Hex,
  isAddress,
} from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { leavesExchange } from './exchange-exits.js';

export interface Call {
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
}
const isTypeTwo = (raw: string): raw is `0x02${string}` => /^0x02(?:[0-9a-f]{2})+$/.test(raw);
/** The fields of a transaction that count here. Null: it isn't one this wallet makes, or it is written in another way than ours. */
export function unsignedCall(raw: string, chainId: number): (Call & { readonly nonce: number }) | null {
  if (!isTypeTwo(raw)) return null;
  try {
    const { accessList, ...tx } = parseTransaction(raw);
    if (tx.type !== 'eip1559' || 'r' in tx || 's' in tx || 'yParity' in tx || accessList?.length || tx.chainId !== chainId || !tx.to)
      return null;
    if (serializeTransaction(tx) !== raw) return null;
    return { to: getAddress(tx.to), value: tx.value ?? 0n, data: tx.data ?? '0x', nonce: tx.nonce ?? 0 };
  } catch {
    return null;
  }
}

/** A permission that is only a way out when it lowers one that stands. The coin itself says whether. `of`: the wallet, or its account for orders. */
interface Lowers {
  readonly token: Address;
  readonly of: 'wallet' | 'account';
  readonly spender: Address;
  readonly to: bigint;
}
export interface Exit {
  readonly lowers: readonly Lowers[];
  /** Coins for the fee of a main key, which can stop everything on a protected account and pays for that itself. It has to be this person's own. */
  readonly feeFor: Address | null;
}
const CLEAR: Exit = { lowers: [], feeFor: null };

/** More than several stops cost on a network where protected accounts are, and too little to be anything else. */
const MOST_FEE_GIFT = 10n ** 16n;
const keeperAbi: Abi = loadArtifact('AccountKeeper').abi;

/** What a call does, when it is written the one way we write it. */
function read<const A extends Abi>(abi: A, data: Hex) {
  try {
    const call = decodeFunctionData({ abi, data });
    const { functionName, args }: { functionName: string; args?: unknown } = call;
    const written: Abi = abi;
    return encodeFunctionData({ abi: written, functionName, args: Array.isArray(args) ? args : [] }) === data ? call : null;
  } catch {
    return null;
  }
}
const isPlace = (value: unknown): value is Address => typeof value === 'string' && isAddress(value, { strict: false });
const same = (a: unknown, b: string): boolean => isPlace(a) && isPlace(b) && isAddressEqual(a, b);
/**
 * Coins that take a payment by name, and how each names itself in it. External: the first two are Circle's on the test networks. The last is on the practice
 * network of our own machines, which has Base Sepolia's number; on the real one nothing can ever be at that address.
 */
const DOLLARS = [
  { chainId: 11_155_111, address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
  { chainId: 84_532, address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e' },
  { chainId: 84_532, address: '0x000000000000000000000000000000000000d011' },
] as const;
const DOLLAR_NAME = { name: 'USDC', version: '2' } as const;
const isDollar = (chainId: number, at: Address): boolean => DOLLARS.some((one) => one.chainId === chainId && same(at, one.address));
const isKnownToken = (chainId: number, at: Address): boolean =>
  isDollar(chainId, at) || (chainId === NETWORK.chainId && NETWORK.tokens.some(({ address }) => same(at, address)));

function lowering(of: Lowers['of'], { to, data }: Pick<Call, 'to' | 'data'>): readonly Lowers[] | null {
  const call = read(TOKEN_ABI, data);
  if (call?.functionName !== 'approve') return null;
  const [spender, units] = call.args;
  return units === 0n ? [] : [{ token: to, of, spender, to: units }];
}

/** The account that carries a wallet's orders does several things at once. Each has to be an end, or a look that changes nothing. */
function endsOrders(chainId: number, data: Hex, wallet: Address): Exit | null {
  const outer = read(ACCOUNTS_ABI, data);
  if (outer?.functionName !== 'executeOwnHooks') return null;
  const lowers: Lowers[] = [];
  let ends = false;
  for (const { target, value, callData, isDelegateCall } of outer.args[0]) {
    if (value !== 0n || isDelegateCall) return null;
    if (same(target, NETWORK.cow.composable)) {
      if (read(COMPOSABLE_ABI, callData)?.functionName !== 'remove' && callData !== removeManyCall.callData) return null;
      ends = true;
    } else if (same(target, NETWORK.cow.poller)) {
      const call = read(POLLER_ABI, callData);
      if (call?.functionName !== 'revokeFromShed' || !same(call.args[1], wallet)) return null;
      ends = true;
    } else if (isKnownToken(chainId, target)) {
      const less = lowering('account', { to: target, data: callData });
      if (less) {
        lowers.push(...less);
        ends = true;
        continue;
      }
      const home = read(TOKEN_ABI, callData);
      if (home?.functionName !== 'transfer' || !same(home.args[0], wallet)) return null;
      ends = true;
    } else if (Object.values(NETWORK.ours).some((ours) => same(target, ours))) {
      if (read(REPEAT_ABI, callData)?.functionName !== 'requireBalance') return null;
    } else return null;
  }
  return ends ? { lowers, feeFor: null } : null;
}

const Limit = z.object({ perDay: z.bigint(), perPayee: z.bigint() });
/** Ends what waits or a claim, says that its owner is there, takes a key's, an allowance's or a coin's say away, or hands all of it to this very wallet. */
function stopsAccount(data: Hex, wallet: Address): boolean {
  const call = read(keeperAbi, data);
  const args: readonly unknown[] = call?.args ?? [];
  switch (call?.functionName) {
    case 'stop':
    case 'stopAll':
    case 'alive':
      return true;
    case 'setDaily':
      return args[1] === zeroAddress;
    case 'setCap':
      return args[3] === 0n;
    case 'allow':
      return z.object({ perDay: z.bigint() }).safeParse(args[2]).data?.perDay === 0n;
    case 'setLimit': {
      const limit = Limit.safeParse(args[2]).data;
      return limit?.perDay === 0n && limit.perPayee === 0n;
    }
    case 'leave':
      return same(args[1], wallet);
    default:
      return false;
  }
}

export interface ExitPlace {
  readonly chainId: number;
  readonly wallet: Address;
  /** Where protected accounts are kept on that network. */
  readonly keeper: Address | null;
}
/** Null: no way out. Otherwise what the chain still has to say about it. */
export function exitOf({ to, value, data }: Call, { chainId, wallet, keeper }: ExitPlace): Exit | null {
  if (value !== 0n) return keeper && data === '0x' && value <= MOST_FEE_GIFT && !same(to, wallet) ? { lowers: [], feeFor: to } : null;
  if (keeper && same(to, keeper)) return stopsAccount(data, wallet) ? CLEAR : null;
  if (chainId === NETWORK.chainId) {
    if (same(to, NETWORK.cow.accounts)) return endsOrders(chainId, data, wallet);
    if (same(to, NETWORK.cow.settlement)) return endsOwnOrder({ chainId, to, value: '0x0', data }, wallet) ? CLEAR : null;
  }
  // At any other contract the same words can mean something else, and it would be the one to say what they do.
  const lowers = isKnownToken(chainId, to) ? lowering('wallet', { to, data }) : null;
  return lowers && { lowers, feeFor: null };
}
/** An order's number ends with the wallet that signed it and its last second. */
const isOrderOf = (uid: string, wallet: Address): uid is Hex =>
  isHex(uid) && uid.length === 114 && uid.slice(66, 106).toLowerCase() === wallet.slice(2).toLowerCase();
/** One order of this very wallet, ended at the contract that fills it. At another contract, or with anything beside it, it is something else. */
export function endsOwnOrder(
  { chainId, to, value, data }: { readonly chainId: number; readonly to: string; readonly value: string; readonly data: string },
  wallet: string,
): boolean {
  if (chainId !== NETWORK.chainId || !same(to, NETWORK.cow.settlement) || !/^0x0*$/.test(value) || !isHex(data) || !isPlace(wallet))
    return false;
  const call = read(SETTLEMENT_ABI, data);
  return call?.functionName === 'invalidateOrder' && isOrderOf(call.args[0], wallet);
}

const ACCOUNT = { name: 'account', type: 'address' };
const CLAIM = [
  { name: 'claim', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
/** What friends sign about a protected account: from a claim on, nothing leaves it, and by standing with its owner a wrong claim ends. */
const KEEPER_TYPES: Readonly<Record<string, readonly { name: string; type: string }[]>> = {
  Recover: [ACCOUNT, { name: 'newOwner', type: 'address' }, { name: 'overrules', type: 'bool' }, ...CLAIM],
  StandWithOwner: [ACCOUNT, ...CLAIM],
};
/** Never takes a payment back that has gone, and moves nothing: the coin's contract refuses that one number from then on. */
const CANCEL_PAYMENT = [
  { name: 'authorizer', type: 'address' },
  { name: 'nonce', type: 'bytes32' },
];

const Typed = z.object({
  primaryType: z.string(),
  domain: z
    .object({
      name: z.string().optional(),
      version: z.string().optional(),
      chainId: z.union([z.number(), z.string(), z.bigint()]).optional(),
      verifyingContract: z.custom<Address>(isPlace).optional(),
    })
    .default({}),
  message: z.record(z.string(), z.unknown()),
});
const Uids = z.array(z.string());
/** `typed`: what is signed, and `digest` its hash. It is held against the same thing written by us, so nothing can hide in how it was written. */
export function isExitTyped(
  typed: unknown,
  { digest, wallet, keeperOn }: { digest: Hex; wallet: Address; keeperOn: (chainId: number) => Address | null },
): boolean {
  const read = Typed.safeParse(typed).data;
  if (!read) return false;
  const { primaryType, domain, message } = read;
  const chainId = Number(domain.chainId);
  const written = (types: Record<string, readonly { name: string; type: string }[]>, at: object): boolean =>
    hashTypedData({ domain: at, types, primaryType, message }) === digest;
  try {
    if (primaryType === 'OrderCancellations') {
      const [uid, more] = Uids.parse(message.orderUids);
      return more === undefined && uid !== undefined && isOrderOf(uid, wallet) && cancellationDigest(uid) === digest;
    }
    if (primaryType === 'CancelAuthorization') {
      const { verifyingContract } = domain;
      return (
        verifyingContract !== undefined &&
        isDollar(chainId, verifyingContract) &&
        same(message.authorizer, wallet) &&
        written({ CancelAuthorization: CANCEL_PAYMENT }, { ...DOLLAR_NAME, chainId, verifyingContract })
      );
    }
    if (leavesExchange(read, { digest, wallet })) return true;
    const fields = Object.hasOwn(KEEPER_TYPES, primaryType) ? KEEPER_TYPES[primaryType] : undefined;
    const keeper = keeperOn(chainId);
    return (
      !!fields &&
      !!keeper &&
      written({ [primaryType]: fields }, { name: 'INTAFACED protected account', version: '1', chainId, verifyingContract: keeper })
    );
  } catch {
    return false;
  }
}

/** Reads the chain. Undefined: the call there failed, as it does at a contract that doesn't know it. */
export type ChainAsk = (method: 'eth_call' | 'eth_getTransactionCount', params: unknown[]) => Promise<unknown>;

/** Whether what only the chain or our own list knows bears it out. */
export async function bornOut(
  { lowers, feeFor }: Exit,
  { wallet, nonce, ask, isOwnKey }: { wallet: Address; nonce: number; ask: ChainAsk; isOwnKey: (key: Address) => Promise<boolean> },
): Promise<boolean> {
  if (feeFor) return isOwnKey(feeFor);
  if (lowers.length === 0) return true;
  // Another one before it that isn't through yet could lower it first, and then this one would raise it.
  if (lowers.some(({ to }) => to > 0n)) {
    const count = await ask('eth_getTransactionCount', [wallet, 'latest']);
    if (typeof count !== 'string' || !isHex(count) || Number(BigInt(count)) !== nonce) return false;
  }
  const call = async <T>(to: Address, data: Hex, result: (said: Hex) => T): Promise<T | null> => {
    const said = await ask('eth_call', [{ to, data }, 'latest']);
    try {
      return typeof said === 'string' && isHex(said) ? result(said) : null;
    } catch {
      return null;
    }
  };
  const account = lowers.some(({ of }) => of === 'account')
    ? await call(NETWORK.cow.accounts, encodeFunctionData({ abi: ACCOUNTS_ABI, functionName: 'proxyOf', args: [wallet] }), (data) =>
        decodeFunctionResult({ abi: ACCOUNTS_ABI, functionName: 'proxyOf', data }),
      )
    : null;
  const less = await Promise.all(
    lowers.map(async ({ token, of, spender, to }) => {
      const owner = of === 'wallet' ? wallet : account;
      const now =
        owner &&
        (await call(token, encodeFunctionData({ abi: TOKEN_ABI, functionName: 'allowance', args: [owner, spender] }), (data) =>
          decodeFunctionResult({ abi: TOKEN_ABI, functionName: 'allowance', data }),
        ));
      return typeof now === 'bigint' && now > to;
    }),
  );
  return less.every(Boolean);
}
