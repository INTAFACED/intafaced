import { BroadcastClosedError, type BroadcastStore } from './broadcast-store.js';

export { BroadcastClosedError };

export async function runDurableBroadcast(opts: {
  readonly store: BroadcastStore;
  readonly idempotencyKey: string;
  readonly sign: () => Promise<string>;
  readonly broadcast: (signedRaw: string) => Promise<string>;
}): Promise<string> {
  const claimed = await opts.store.claim(opts.idempotencyKey);
  if (claimed.kind === 'done') return claimed.txHash;
  if (claimed.kind === 'closed') throw new BroadcastClosedError(opts.idempotencyKey);

  let signedRaw: string;
  if (claimed.kind === 'resume') {
    signedRaw = claimed.signedRaw;
  } else {
    signedRaw = await opts.sign();
    await opts.store.putSigned(opts.idempotencyKey, signedRaw);
  }

  if (!signedRaw || !(await opts.store.hasSigned(opts.idempotencyKey))) {
    throw new Error(`durable broadcast refused for ${opts.idempotencyKey}: putSigned must precede RPC`);
  }

  const hash = await opts.broadcast(signedRaw);
  return opts.store.put(opts.idempotencyKey, hash);
}
