import { concat, decodeFunctionData, isHex, keccak256, parseTransaction, type Address, type Hex, type TransactionSerialized } from 'viem';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { numbersOver } from '../numbers-over.js';
import type { KeeperClient } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/**
 * What our service handed in for main keys. A browser forgets it with a sign-out and a second device never knew it, and the network forgets too: so whatever
 * was handed in and isn't final counts here, at every number. The same call never goes out under a second number while the network can still take the
 * first. A stop and a sign of life are the only things that ask nobody.
 */
export interface Of {
  readonly chainId: number;
  readonly signer: Address;
}
export interface OneSend {
  readonly hash: Hex;
  readonly nonce: number;
  /** Tells whether another one does the same. */
  readonly call: Hex;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly urgent: boolean;
}
export interface Noted extends OneSend {
  readonly tooLow: boolean;
}
/** `new` and `again`: it may go. `twin`: the same call can still go in under another number. `gave way`: a stop took its place since. */
export type Verdict = 'new' | 'again' | 'twin' | 'gave way';
export interface SendNotes {
  /** Decides and writes in one step for a key, and no two of them run at once. `over`: those that went in, or never can any more. */
  note(of: Of, one: OneSend, over: (noted: Noted) => boolean): Promise<Verdict>;
  /** From that number on, the oldest first. */
  from(of: Of, nonce: number): Promise<readonly Noted[]>;
  /** One try of it surely never went. It is gone once that is so of every try: nobody can say it of somebody else's. */
  forget(of: Of, hash: Hex): Promise<void>;
  tooLow(of: Of, hash: Hex): Promise<void>;
}

const URGENT: ReadonlySet<string> = new Set(['stop', 'stopAll', 'alive']);
/** What somebody does while another one may be taking their money. It takes nothing out and loosens nothing. */
export function isUrgent(data: Hex): boolean {
  try {
    return URGENT.has(decodeFunctionData({ abi, data }).functionName);
  } catch {
    return false;
  }
}
export const callOf = (keeper: Address, data: Hex): Hex => keccak256(concat([keeper, data]));
export function sendOf(raw: TransactionSerialized & Hex, keeper: Address): OneSend {
  const { nonce = 0, data = '0x', maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = parseTransaction(raw);
  return { hash: keccak256(raw), nonce, call: callOf(keeper, data), maxFeePerGas, maxPriorityFeePerGas, urgent: isUrgent(data) };
}

/** `all`: every one of this key, the oldest first. */
export function judge(all: readonly Noted[], one: OneSend, over: (noted: Noted) => boolean): Verdict {
  const at = all.findIndex(({ hash }) => hash === one.hash);
  if (one.urgent) return at < 0 ? 'new' : 'again';
  // It was judged when it came the first time. Handed in again it only mustn't push out what somebody pressed after it, to stop something.
  if (at >= 0) return all.slice(at + 1).some(({ nonce, urgent }) => urgent && nonce === one.nonce) ? 'gave way' : 'again';
  return all.some((other) => other.call === one.call && other.nonce !== one.nonce && !over(other)) ? 'twin' : 'new';
}

/** Which ones are over, by the same reading of the network as for the everyday wallet. */
export async function whatIsOver(
  client: KeeperClient,
  notes: SendNotes,
  { call, ...of }: Of & Pick<OneSend, 'call'>,
): Promise<(noted: Noted) => boolean> {
  const same = (await notes.from(of, 0)).filter((one) => one.call === call);
  if (same.length === 0) return () => false;
  const over = await numbersOver(
    (method, params) => client.request<{ Method: string; Parameters: unknown[]; ReturnType: unknown }>({ method, params }),
    of.signer,
    async (from) => same.filter(({ nonce }) => nonce >= from),
  );
  return ({ nonce }) => over(nonce);
}

const word = z.custom<Hex>((value) => isHex(value));
const Row = z.object({
  hash: word,
  nonce: z.coerce.number().int(),
  call: word,
  max_fee_per_gas: z.string(),
  max_priority_fee_per_gas: z.string(),
  urgent: z.boolean(),
  too_low: z.boolean(),
});
/** One thing at a time for one key. */
const lockOf = ({ chainId, signer }: Of): string => `protocol.main_key_sends:${signer.toLowerCase()}:${chainId}`;
export function postgresSendNotes(sql: Sql): SendNotes {
  const read = async (by: Sql | TransactionSql, { chainId, signer }: Of, nonce: number): Promise<Noted[]> =>
    Row.array()
      .parse(
        await by`
          SELECT hash, nonce, call, max_fee_per_gas, max_priority_fee_per_gas, urgent, too_low FROM protocol.main_key_sends
          WHERE chain_id = ${chainId} AND signer = ${signer.toLowerCase()} AND nonce >= ${nonce} ORDER BY at`,
      )
      .map((row) => ({
        hash: row.hash,
        nonce: row.nonce,
        call: row.call,
        maxFeePerGas: BigInt(row.max_fee_per_gas),
        maxPriorityFeePerGas: BigInt(row.max_priority_fee_per_gas),
        urgent: row.urgent,
        tooLow: row.too_low,
      }));
  return {
    from: (of, nonce) => read(sql, of, nonce),
    async note(of, one, over) {
      const [chainId, signer] = [of.chainId, of.signer.toLowerCase()];
      const said = await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${lockOf(of)}))`;
        const verdict = judge(await read(tx, of, 0), one, over);
        if (verdict === 'new')
          await tx`
            INSERT INTO protocol.main_key_sends (chain_id, signer, hash, nonce, call, max_fee_per_gas, max_priority_fee_per_gas, urgent)
            VALUES (${chainId}, ${signer}, ${one.hash}, ${one.nonce}, ${one.call}, ${String(one.maxFeePerGas)}, ${String(one.maxPriorityFeePerGas)}, ${one.urgent})`;
        if (verdict === 'again')
          await tx`
            UPDATE protocol.main_key_sends SET tries = tries + 1
            WHERE chain_id = ${chainId} AND signer = ${signer} AND hash = ${one.hash}`;
        return () => verdict;
      });
      return said();
    },
    async forget({ chainId, signer }, hash) {
      const its = sql`chain_id = ${chainId} AND signer = ${signer.toLowerCase()} AND hash = ${hash}`;
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${lockOf({ chainId, signer })}))`;
        await tx`DELETE FROM protocol.main_key_sends WHERE ${its} AND tries <= 1`;
        await tx`UPDATE protocol.main_key_sends SET tries = tries - 1 WHERE ${its}`;
      });
    },
    async tooLow({ chainId, signer }, hash) {
      await sql`
        UPDATE protocol.main_key_sends SET too_low = true
        WHERE chain_id = ${chainId} AND signer = ${signer.toLowerCase()} AND hash = ${hash}`;
    },
  };
}
