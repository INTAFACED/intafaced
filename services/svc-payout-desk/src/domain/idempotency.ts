import { Refusal } from '../errors.js';
import { sha256 } from '../ids.js';

/** What the firm sent with its `Idempotency-Key`: the same key with the same request gives the same thing back. */
export interface Keyed {
  readonly key: string;
  readonly hash: string;
}

export function readKey(header: string | string[] | undefined): string {
  if (typeof header !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(header))
    throw new Refusal('payout_desk.idempotency_key_missing', 'Send an Idempotency-Key header, so that a repeat cannot make a second one.');
  return header;
}
export const keyed = (header: string | string[] | undefined, body: unknown): Keyed => ({
  key: readKey(header),
  hash: sha256(JSON.stringify(body)),
});

export function sameRequest(stored: string, request: Keyed): void {
  if (stored !== request.hash)
    throw new Refusal('payout_desk.idempotency_key_reused', 'This Idempotency-Key was already used for something else.');
}
