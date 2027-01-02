import type { Sells } from '@intafaced/rail-kit';
import type { Address, Hex } from 'viem';
import type { Order } from '../abroad/partner.js';

/** A shop whose passes they make. */
export interface PassShopSold {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly sells: Sells;
}
/** Their last word about one pass, with their signature under it. A pass that is made brings its code: what the till reads. */
export type Made =
  { readonly made: true; readonly code: string; readonly signature: Hex } | { readonly made: false; readonly signature: Hex };
/**
 * A firm that makes passes of shops and gets dollars for them. It reads what it should make out of the text that the person's wallet signed. It may throw at
 * any time, and then nobody knows what it did, so it is asked again about the same payment.
 */
export interface Supplier {
  /** Where their dollars go, and whose signature counts. */
  readonly address: Address;
  shops(): readonly PassShopSold[];
  /** Makes it once, however often it is asked, and gives the same code each time. */
  make(order: Order): Promise<Made>;
  /** What became of it. It makes nothing. Null: they never had it, or it is still on its way to them. */
  found(order: Order): Promise<Made | null>;
  /** They never make it from here on, and say so. Where they have made it already they give that, and it stays so. */
  end(order: Order): Promise<Made>;
}
