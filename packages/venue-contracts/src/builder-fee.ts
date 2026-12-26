import type { Amount } from '@intafaced/ledger-client/money';

/** External: Hyperliquid, "Place an order": `s` in an order's `builder` counts thousandths of a percent of the fee, for up to 5 addresses. */
export const WHOLE_BUILDER_FEE = 100_000;
export const MAX_BUILDER_FEE_SHARES = 5;

/**
 * A part of the builder fee that the venue itself credits to somebody else, with every fill: the leader of the partner desk its owner
 * joined. 60_000 is 60%. What is left stays with the builder. A count, never an amount of money.
 */
export interface BuilderFeeShare {
  readonly address: string;
  readonly perHundredThousand: number;
}

export interface OrderBuilderFee {
  readonly builder: string;
  readonly feeBps: Amount;
  /** Absent: the whole fee is the builder's, and the signed order is what it was before there were shares. */
  readonly shares?: readonly BuilderFeeShare[];
}

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Why these parts can't be signed, or null. The builder always keeps something, so what is ours is never a fee of nothing. */
export function builderFeeSharesProblem({ builder, shares = [] }: Pick<OrderBuilderFee, 'builder' | 'shares'>): string | null {
  if (shares.length > MAX_BUILDER_FEE_SHARES) return `a builder fee is split between at most ${MAX_BUILDER_FEE_SHARES} addresses`;
  const to = shares.map((one) => one.address.toLowerCase());
  if (to.some((address) => !ADDRESS.test(address))) return 'a part of the builder fee goes to an address: 0x and 40 hex digits';
  if (to.includes(builder.toLowerCase())) return 'the builder keeps what is left of its fee and is not named again';
  if (new Set(to).size !== to.length) return 'each address is named once in a builder fee';
  if (shares.some((one) => !Number.isSafeInteger(one.perHundredThousand) || one.perHundredThousand <= 0))
    return 'a part of the builder fee is a whole number of thousandths of a percent, above zero';
  if (shares.reduce((sum, one) => sum + one.perHundredThousand, 0) >= WHOLE_BUILDER_FEE)
    return 'the parts of a builder fee add up to less than all of it';
  return null;
}

/** The fee as it is kept with an order: addresses in small letters, and no word about shares where there are none. */
export function builderFeeOnOrder(fee: OrderBuilderFee): OrderBuilderFee {
  const shares = (fee.shares ?? []).map((one) => ({ address: one.address.toLowerCase(), perHundredThousand: one.perHundredThousand }));
  return { builder: fee.builder.toLowerCase(), feeBps: fee.feeBps, ...(shares.length > 0 ? { shares } : {}) };
}

/** External: a part is credited in hundred-millionths. */
const SHARE_UNIT = 10_000_000_000n;

/**
 * What a fee charged on one fill brings to whom. Each part is rounded down, and the builder has the rest, so they always add up to the fee.
 * External: the venue does not say how it rounds a part. On its test network it was not to a millionth (24 Dec 2026); down to a
 * hundred-millionth fits what it credited, and for whole percents of a fee in millionths that is the exact part.
 */
export function splitBuilderFee(
  fee: Amount,
  shares: readonly BuilderFeeShare[] | undefined,
): { readonly kept: Amount; readonly given: readonly { readonly address: string; readonly amount: Amount }[] } {
  const given = (shares ?? []).map((one) => {
    const exact = (fee * BigInt(one.perHundredThousand)) / BigInt(WHOLE_BUILDER_FEE);
    return { address: one.address, amount: exact - (exact % SHARE_UNIT) };
  });
  return { kept: given.reduce((left, one) => left - one.amount, fee), given };
}
