import { landed as landedIn } from '@intafaced/contracts/in-a-block';
import type { ProtectedAccountCheck } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import {
  BaseError,
  decodeErrorResult,
  isAddressEqual,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  toFunctionSelector,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import {
  FeeCapTooLowError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  NonceTooLowError,
  TipAboveFeeCapError,
} from 'viem';
import { getNodeError } from 'viem/utils';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper, KeeperClient } from './look.js';
import { isUrgent, sendOf, type Noted, type OneSend } from './sends.js';

const { abi } = loadArtifact('AccountKeeper');
/** The dearest calls, `make` and `take` with ten guardians, take about a tenth of this. */
export const MOST_GAS = 5_000_000n;
/**
 * A payment is counted in pieces of three hours, for everybody, for its address and for the allowance it came from. The first one in a piece writes each
 * of them anew, 51,300 more together. The gas is read before somebody confirms, so what goes out after such a border needs more than was read. This comes
 * on top of the three tenths that everything gets, which alone are just too few for a payment through an allowance.
 */
const PAID_LATER = 50_000n;
const PAY = toFunctionSelector('pay(address,address,address,uint256)');
const isPayment = (data: Hex): boolean => data.startsWith(PAY);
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

/** More than this takes the place of another one: a node wants a tenth more of both. */
const above = (fee: bigint): bigint => (fee * 9n) / 8n + 1n;
/**
 * What an urgent one pays, so that it takes the place of whatever has its number. `there`: what we handed in with that number, the oldest first, and null
 * while that can't be read. Nobody tells what an unknown one pays, nor how much was too low, so then it is twice as much.
 */
export function feeAhead(
  now: { readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint },
  there: readonly Noted[] | null,
  isTaken: boolean,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const all = there ?? [];
  if (all.length === 0 && !isTaken) return now;
  const isBlind = all.length === 0 || all.at(-1)?.tooLow === true;
  const rise = (fee: bigint, of: readonly bigint[]): bigint => {
    const most = of.reduce((a, b) => (a > b ? a : b), isBlind ? fee : 0n);
    const wants = isBlind ? 2n * most + 1n : above(most);
    return wants > fee ? wants : fee;
  };
  const tip = rise(
    now.maxPriorityFeePerGas,
    all.map((one) => one.maxPriorityFeePerGas),
  );
  const each = rise(
    now.maxFeePerGas,
    all.map((one) => one.maxFeePerGas),
  );
  return { maxFeePerGas: each > tip ? each : tip, maxPriorityFeePerGas: tip };
}

/** Never the very same signature as before: that one may have given way to a stop, and is handed in no more. */
function unlike<F extends { readonly maxFeePerGas: bigint }>(now: F, there: readonly Noted[]): F {
  let each = now.maxFeePerGas;
  while (there.some((one) => one.maxFeePerGas === each)) each += 1n;
  return { ...now, maxFeePerGas: each };
}

/**
 * Tries the call on the newest block, and says what sending it takes. A stop and a sign of life take the first number that no block has, whatever waits
 * there; everything else comes behind it. `there`: what we handed in with a number.
 */
export async function checkCall(
  { client, keeper }: Keeper,
  { from, data }: { readonly from: Address; readonly data: Hex },
  there: (nonce: number) => Promise<readonly Noted[]> = () => Promise.resolve([]),
): Promise<ProtectedAccountCheck> {
  const call = { account: from, to: keeper, data };
  try {
    await client.call(call);
  } catch (err) {
    const revert = revertIn(err);
    if (revert) return refusedBecause(revert);
    throw err;
  }
  const [gas, asks, pending, settled, has] = await Promise.all([
    // On the same block as the call above. Nodes else count in what still waits, and then the same thing pressed twice looks like a node that fails.
    client.estimateGas({ ...call, blockTag: 'latest' }),
    client.estimateFeesPerGas(),
    client.getTransactionCount({ address: from, blockTag: 'pending' }),
    client.getTransactionCount({ address: from, blockTag: 'latest' }),
    client.getBalance({ address: from }),
  ]);
  const urgent = isUrgent(data);
  const nonce = urgent ? settled : pending;
  // Our notes only make a stop dearer, so without them it still goes. Everything else waits until they can be read.
  const fees = urgent ? feeAhead(asks, await there(nonce).catch(() => null), pending > settled) : unlike(asks, await there(nonce));
  const most = (gas * 13n) / 10n + (isPayment(data) ? PAID_LATER : 0n);
  return {
    is: 'good',
    nonce,
    ahead: Math.max(0, pending - settled),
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

/** Whose key signed it, what it asks of the contract, and how it stands in line. */
export async function signedCall(raw: Hex, keeper: Address): Promise<{ from: Address; data: Hex; one: OneSend }> {
  if (!isSigned(raw)) throw new Error('not a signed transaction');
  const from = await recoverTransactionAddress({ serializedTransaction: raw });
  return { from, data: parseTransaction(raw).data ?? '0x', one: sendOf(raw, keeper) };
}

/**
 * What a node says about the transaction itself, by which it can't be on its way: nobody pays its fee, or its figures are wrong. Every other answer says
 * nothing about where it is. A node that is busy may have passed it on, one that is behind knows neither it nor its number, and `nonce too low` is also
 * what the very same one hears once it is in.
 */
const NEVER_WENT = [InsufficientFundsError, FeeCapTooLowError, IntrinsicGasTooHighError, IntrinsicGasTooLowError, TipAboveFeeCapError];
function neverWent(err: unknown): boolean {
  if (!(err instanceof BaseError)) return false;
  const said = getNodeError(err, {});
  return NEVER_WENT.some((one) => said instanceof one);
}

/** Another one has its number and pays as much, or its number is over: this very signature gets in nowhere. */
export function lostItsPlace(err: unknown): 'too low' | 'over' | null {
  if (!(err instanceof BaseError)) return null;
  const said = `${err.message}\n${err.details}`;
  return /underpriced/i.test(said) ? 'too low' : getNodeError(err, {}) instanceof NonceTooLowError ? 'over' : null;
}

/**
 * Hands it to the network. The same one twice goes in once, and both times this says so. It throws while nobody can say whether it went. `mayGo` is asked
 * in the last moment, and only for one that the network doesn't know yet: nobody can take back one that is there.
 */
export async function handIn<H = never>(
  client: KeeperClient,
  raw: Hex,
  mayGo: () => Promise<H | null> = () => Promise.resolve(null),
): Promise<{ hash: Hex } | { refused: string } | { held: H }> {
  const hash = keccak256(raw);
  const known = () =>
    client.getTransaction({ hash }).then(
      () => true,
      () => false,
    );
  if (await known()) return { hash };
  const held = await mayGo();
  if (held !== null) return { held };
  try {
    return { hash: await client.sendRawTransaction({ serializedTransaction: raw }) };
  } catch (err) {
    if (await known()) return { hash };
    if (neverWent(err)) return { refused: 'the network turned it down' };
    throw err;
  }
}

/** The same reading of the network as the page's own. `failed` only once no block can change it: whoever hears it may do the same thing again. */
export async function landed(client: KeeperClient, hash: Hex): Promise<'unseen' | 'waiting' | 'done' | 'failed'> {
  const at = await landedIn(
    (method, params) => client.request<{ Method: string; Parameters: unknown[]; ReturnType: unknown }>({ method, params }),
    hash,
  );
  if (!at) throw new Error('the node said nothing of this transaction that can be read');
  return at.is;
}

/**
 * Counts what each person handed in during the last hour. The same transaction again is no new one: the app hands it in anew for as long as nobody has
 * seen it. In memory: it protects our node, and no money hangs on it.
 */
export function handInLimit(most = SENDS_AN_HOUR, now: () => number = Date.now) {
  const sent = new Map<string, Map<string, number>>();
  return (userId: string, hash: string): boolean => {
    const since = now() - HOUR_MS;
    if (sent.size > 10_000) for (const [who, all] of sent) if (![...all.values()].some((at) => at > since)) sent.delete(who);
    const mine = new Map([...(sent.get(userId) ?? [])].filter(([, at]) => at > since));
    if (mine.has(hash)) return true;
    if (mine.size >= most) return false;
    sent.set(userId, mine.set(hash, now()));
    return true;
  };
}
