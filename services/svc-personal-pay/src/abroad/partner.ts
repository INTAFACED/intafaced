import type { Abroad, RateQuote } from '@intafaced/rail-kit';
import type { PayPlace, SpendTerms } from '@intafaced/personal-pay-vault';
import type { Address, Hex } from 'viem';

/** What the partner says of a shop whose code they know. Null from them: they can't pay it. */
export interface KnownShop {
  readonly name: string;
  readonly city: string;
  /** A bill that somebody has paid already. */
  readonly taken: boolean;
  /** The shop doesn't take money through them any more. */
  readonly closed: boolean;
}
/** A code to try it with. Only a made-up partner has any. */
export interface Sample {
  readonly code: string;
  readonly name: string;
  readonly country: string;
  readonly about: string;
  readonly currency: Abroad;
  /** As it is written in the code. Null: whoever pays types it. */
  readonly amount: string | null;
}
/** Their last word about one payment, with their signature under it. */
export interface Word {
  readonly made: boolean;
  readonly signature: Hex;
}
/** One payment as the partner hears of it: everything they need to find out by themselves whether they should make it. */
export interface Order {
  /** The payment's own id with us. Together with `agreed` it makes the purpose in its terms. */
  readonly id: string;
  readonly at: PayPlace;
  readonly terms: SpendTerms;
  readonly agreed: string;
  /** After this their word could come too late to count, and the dollars would be back with the payer. So nobody pays a shop any more, whoever asks. In milliseconds. */
  readonly before: number;
}
/**
 * A licensed firm that pays shops in their own money and gets dollars for it. We never tell it whom to pay: it reads the shop's code itself, out of the
 * text that the person's wallet signed. It may throw at any time, and then nobody knows what it did, so it is asked again about the same payment.
 */
export interface Partner {
  /** Where their dollars go, and whose signature counts. */
  readonly address: Address;
  shop(code: string): Promise<KnownShop | null>;
  /** Makes it once, however often it is asked, and says the same each time. */
  pay(order: Order): Promise<Word>;
  /** What became of it. It starts nothing. Null: they never had it, or it is still on its way to them. */
  found(order: Order): Promise<Word | null>;
  samples(): readonly Sample[];
}
/** What one place says a dollar buys. It throws, or says nothing, when it doesn't know. */
export interface RateSource {
  readonly id: string;
  read(currency: Abroad): Promise<RateQuote | null>;
}
