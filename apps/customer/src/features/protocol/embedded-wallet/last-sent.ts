/**
 * What became of the last transactions that this wallet handed in. There is one answer for it, found out in one place, and every sentence and every next
 * step follows from it. Under one number the network takes one transaction, so all of one number are asked about together.
 */
import type { NodeRead } from './provider-client';

export type Hex = `0x${string}`;
/** One that our service gave to the network, or that this page gave to our service without hearing back. */
export interface Handed {
  readonly hash: string;
  readonly nonce: number;
  /** A hash of network, recipient, value and data: whether another one means the same. */
  readonly call: string;
  readonly to: string;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  /** By this page's clock. */
  readonly at: number;
}

export type Standing =
  /** The network has it, and it isn't in a block yet. */
  | { readonly is: 'on its way'; readonly one: Handed }
  /** Nobody can say. It may still arrive. */
  | { readonly is: 'may be on its way'; readonly one: Handed }
  | { readonly is: 'in a block'; readonly one: Handed }
  /** Another one took its number. */
  | { readonly is: 'can’t come any more' };

/** So long one without an answer is waited for, before something else may take its number. */
export const WAITS_MS = 5 * 60_000;
export const waitsUntil = (handed: readonly Handed[]): number => Math.max(...handed.map(({ at }) => at)) + WAITS_MS;

export type Ask = (method: Parameters<NodeRead>[0], params: unknown[]) => Promise<unknown>;
/** Null: the node says that it has nothing. Undefined: nobody answered, or with something that is no answer. */
export const itself = (answer: unknown, hash: string, name: string): Record<string, unknown> | null | undefined => {
  if (answer === null) return null;
  if (typeof answer !== 'object') return undefined;
  const one = answer as Record<string, unknown>;
  return typeof one[name] === 'string' && one[name].toLowerCase() === hash.toLowerCase() ? one : undefined;
};

/**
 * `handed`: every one of a single number, the newest first. `used`: how many of this wallet are in blocks, read before this. Whatever went in before that
 * has its receipt by now, so one without it can't be the one that used the number up. Null: nobody could say.
 */
export async function standing(ask: Ask, handed: readonly [Handed, ...Handed[]], used: bigint | null): Promise<Standing> {
  const looks = await Promise.all(
    handed.map(async (one) => {
      const [known, receipt] = await Promise.all([
        ask('eth_getTransactionByHash', [one.hash]),
        ask('eth_getTransactionReceipt', [one.hash]),
      ]);
      return { one, known: itself(known, one.hash, 'hash'), receipt: itself(receipt, one.hash, 'transactionHash') };
    }),
  );
  const there = looks.find(({ receipt }) => receipt);
  if (there) return { is: 'in a block', one: there.one };
  const known = looks.find((look) => look.known);
  if (known) return { is: 'on its way', one: known.one };
  const none = looks.every((look) => look.known === null && look.receipt === null);
  if (none && used !== null && used > BigInt(handed[0].nonce)) return { is: 'can’t come any more' };
  return { is: 'may be on its way', one: handed[0] };
}
