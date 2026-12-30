import type { ProtectedAccountCheck } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import {
  BaseError,
  decodeErrorResult,
  isAddressEqual,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper, KeeperClient } from './look.js';

const { abi } = loadArtifact('AccountKeeper');
/** The dearest calls, `make` and `take` with ten guardians, take about a tenth of this. */
export const MOST_GAS = 5_000_000n;
/** So many transactions one person may hand in within an hour. A set-up takes two or three, and a recovery as many. */
export const SENDS_AN_HOUR = 60;
const HOUR_MS = 3_600_000;

const one = z.tuple([z.bigint()]);
const WHY = { NotYours: 'not yours', NotAllowed: 'not allowed', NotPaid: 'not paid' } as const;
const isWhy = (name: string): name is keyof typeof WHY => Object.hasOwn(WHY, name);

/** The contract's own answer in an error of the node. Null: there is none, so the node itself failed. */
function revertIn(err: unknown): Hex | null {
  if (!(err instanceof BaseError)) return null;
  const found = err.walk((cause) => typeof Reflect.get(Object(cause), 'data') === 'string' || Reflect.has(Object(cause), 'data'));
  const said: unknown = found ? Reflect.get(found, 'data') : null;
  const data = typeof said === 'object' && said !== null ? Reflect.get(said, 'data') : said;
  return typeof data === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(data) ? `0x${data.slice(2)}` : null;
}

export function refusedBecause(data: Hex): ProtectedAccountCheck {
  try {
    const { errorName, args } = decodeErrorResult({ abi, data });
    if (errorName === 'TooSoon') return { is: 'refused', why: 'too soon', from: Number(one.parse(args)[0]) };
    if (errorName === 'Disputed') return { is: 'refused', why: 'disputed', until: Number(one.parse(args)[0]) };
    if (errorName === 'OverLimit') return { is: 'refused', why: 'over limit', left: String(one.parse(args)[0]) };
    if (isWhy(errorName)) return { is: 'refused', why: WHY[errorName] };
  } catch {
    // Safe or a token said no in words of its own.
  }
  return { is: 'refused', why: 'unknown' };
}

/** Tries the call on the newest block, and says what sending it takes. */
export async function checkCall({ client, keeper }: Keeper, from: Address, data: Hex): Promise<ProtectedAccountCheck> {
  const call = { account: from, to: keeper, data };
  try {
    await client.call(call);
  } catch (err) {
    const revert = revertIn(err);
    if (revert) return refusedBecause(revert);
    throw err;
  }
  const [gas, fees, nonce, has] = await Promise.all([
    client.estimateGas(call),
    client.estimateFeesPerGas(),
    client.getTransactionCount({ address: from, blockTag: 'pending' }),
    client.getBalance({ address: from }),
  ]);
  // The gas is read a block before it is used, and a payment into a fresh slot takes more then.
  const most = (gas * 13n) / 10n;
  return {
    is: 'good',
    nonce,
    gas: String(most),
    maxFeePerGas: String(fees.maxFeePerGas),
    maxPriorityFeePerGas: String(fees.maxPriorityFeePerGas),
    has: String(has),
    costs: String(most * fees.maxFeePerGas),
  };
}

const isSigned = (raw: Hex): raw is TransactionSerialized => raw.startsWith('0x02');

/**
 * Null when this transaction may go on; else what is wrong with it. We are no open relay: it goes to our contract on this network, carries no coin and
 * creates nothing, and somebody really signed it.
 */
export async function wrongWith(raw: Hex, chainId: number, keeper: Address): Promise<string | null> {
  if (!isSigned(raw)) return 'only a transaction of type 2 is taken';
  try {
    const tx = parseTransaction(raw);
    if (tx.chainId !== chainId) return 'it is for another network';
    if (!tx.to || !isAddressEqual(tx.to, keeper)) return 'it goes somewhere else';
    if ((tx.value ?? 0n) !== 0n) return 'it carries coins, and the contract takes none';
    if ('accessList' in tx && tx.accessList?.length) return 'it has an access list';
    if (!tx.gas || tx.gas > MOST_GAS) return 'its gas is out of bounds';
    await recoverTransactionAddress({ serializedTransaction: raw });
    return null;
  } catch {
    return 'it can’t be read, or nobody signed it';
  }
}

/** Hands it to the network. The same one twice goes in once, and both times this says so. */
export async function handIn(client: KeeperClient, raw: Hex): Promise<{ hash: Hex } | { refused: string }> {
  const hash = keccak256(raw);
  const known = () =>
    client.getTransaction({ hash }).then(
      () => true,
      () => false,
    );
  if (await known()) return { hash };
  try {
    return { hash: await client.sendRawTransaction({ serializedTransaction: raw }) };
  } catch (err) {
    if (await known()) return { hash };
    // The node answered and wouldn't have it. Any other failure says nothing about whether it went in.
    const no = err instanceof BaseError ? err.walk((cause) => typeof Reflect.get(Object(cause), 'code') === 'number') : null;
    if (no) return { refused: 'the network turned it down' };
    throw err;
  }
}

export async function landed(client: KeeperClient, hash: Hex): Promise<'unseen' | 'waiting' | 'done' | 'failed'> {
  const missing = (err: unknown): null => {
    if (err instanceof BaseError && err.name.endsWith('NotFoundError')) return null;
    throw err;
  };
  const receipt = await client.getTransactionReceipt({ hash }).catch(missing);
  if (receipt) return receipt.status === 'success' ? 'done' : 'failed';
  return (await client.getTransaction({ hash }).catch(missing)) ? 'waiting' : 'unseen';
}

/** Counts what each person handed in during the last hour. In memory: it protects our node, and no money hangs on it. */
export function handInLimit(most = SENDS_AN_HOUR, now: () => number = Date.now) {
  const sent = new Map<string, number[]>();
  return (userId: string): boolean => {
    const since = now() - HOUR_MS;
    if (sent.size > 10_000) for (const [who, at] of sent) if ((at.at(-1) ?? 0) < since) sent.delete(who);
    const mine = (sent.get(userId) ?? []).filter((at) => at > since);
    if (mine.length >= most) return false;
    sent.set(userId, [...mine, now()]);
    return true;
  };
}
