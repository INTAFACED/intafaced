import { createHash } from 'node:crypto';
import { formatAmount, type Amount } from '@intafaced/money-math';
import {
  actionHash,
  l1TypedData,
  splitSignature,
  typedDataDigest,
  type L1TypedData,
  type MsgpackValue,
} from '@intafaced/venue-hyperliquid';
import type { Split } from './split.js';

/** The same account and key always give the same id, so the same intent is always the same order. */
export function cloidOf(account: string, idempotencyKey: string): string {
  return `0x${createHash('sha256').update(`intafaced.partner-desk\n${account}\n${idempotencyKey}`).digest('hex').slice(0, 32)}`;
}

export interface OrderTerms {
  readonly asset: number;
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly limitPrice: Amount;
  readonly tif: 'Gtc' | 'Ioc' | 'Alo';
  readonly reduceOnly: boolean;
  readonly cloid: string;
}

/**
 * External: the venue hashes the action with its keys in this order. For the split that is `b, f, s`, and `b, s` inside each
 * entry: asked on the testnet on 22 December 2026, any other order recovers a different signer, and a made-up key is
 * refused with HTTP 422.
 */
export function orderAction(order: OrderTerms, split: Split): Record<string, MsgpackValue> {
  return {
    type: 'order',
    orders: [
      {
        a: order.asset,
        b: order.side === 'buy',
        p: formatAmount(order.limitPrice),
        s: formatAmount(order.size),
        r: order.reduceOnly,
        t: { limit: { tif: order.tif } },
        c: order.cloid,
      },
    ],
    grouping: 'na',
    builder: { b: split.builder, f: split.feeTenthsBp, s: split.recipients.map((r) => ({ b: r.address, s: r.share })) },
  };
}

export function orderTypedData(actionJson: string, nonce: bigint, expiresAfter: bigint): { typed: L1TypedData; digest: string } {
  const action: MsgpackValue = JSON.parse(actionJson);
  const typed = l1TypedData(actionHash(action, null, nonce, expiresAfter));
  return { typed, digest: typedDataDigest(typed) };
}

/** The exact text that is stored first and then sent, once or again. */
export function signedBody(
  actionJson: string,
  { nonce, expiresAfter, signature }: { nonce: bigint; expiresAfter: bigint | null; signature: string },
): string {
  return `{"action":${actionJson},"nonce":${nonce},"signature":${JSON.stringify(splitSignature(signature))},"vaultAddress":null,"expiresAfter":${expiresAfter}}`;
}
