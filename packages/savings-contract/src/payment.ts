export interface BeforePayment {
  readonly need: bigint;
  /** What the wallet has for it, without what is promised to somebody. */
  readonly wallet: bigint;
  /** What stays ready in the wallet, as they chose. */
  readonly keep: bigint;
  /** What the pool pays out this second, and all that is in it. */
  readonly can: bigint;
  readonly worth: bigint;
}
/** `out`: what comes out of savings for it. `wallet` and `earning`: what is left in each after the payment. */
export interface AfterPayment {
  readonly out: bigint;
  readonly wallet: bigint;
  readonly earning: bigint;
}
/**
 * A payment that savings help with. The service moves money by it and the app's review says it before the yes, so what somebody reads is what happens.
 * What the wallet lacks comes out, and with it what stays ready there: one move instead of two. Every amount is in the same smallest unit. Null: together
 * they can't pay it now.
 */
export function payWithSavings({ need, wallet, keep, can, worth }: BeforePayment): AfterPayment | null {
  const lacks = need - wallet;
  if (lacks <= 0n) return { out: 0n, wallet: -lacks, earning: worth };
  if (can < lacks) return null;
  const out = lacks + keep < can ? lacks + keep : can;
  return { out, wallet: out - lacks, earning: worth - out };
}
