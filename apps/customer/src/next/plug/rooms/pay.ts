import type { BankPart, Destination } from './bank.ts';
import type { CardPart } from './card.ts';
import type { AbroadPrice, AbroadShop } from '@intafaced/personal-pay-contract';
import type { SpendState, WayId } from '@intafaced/money-contract/ways';
export interface Terms {
  id: string;
  shop: string;
  category: string;
  minor: string;
}
export interface TillBill extends Terms {
  heldMinor?: string | undefined;
  state: 'open' | 'checking' | 'paid' | 'refunded' | 'partially_refunded' | 'partially_paid' | 'review' | 'declined' | 'expired';
  mine: boolean;
  seller: boolean;
  cardId: string | null;
}
export interface ShopWay {
  way: 'qr' | 'card' | 'bank';
  totalMinor: string | null;
  why: string | null;
}
export interface ShopCode {
  ways: readonly ShopWay[];
  scheme: string;
  currency: string;
  name: string | null;
  recipient: string;
  amount: string | null;
  /** What the shop adds to its bill, in its own money or as a part of it. */
  charge?: { readonly fixed: string } | { readonly percent: string } | null;
  asksTip?: boolean;
  bill?: string | null;
  /** The last day it may be paid on, as 2027-01-31. */
  until?: string | null;
}
export interface PayTarget {
  kind: 'bank' | 'bill' | 'person' | 'address' | 'shop' | 'checkout' | 'unknown';
  value: string;
  account?: Destination;
  shop?: ShopCode;
  why?: string;
}
/** What they type themselves, in the shop's money. A code that names its amount takes none. */
export interface AbroadSaid {
  readonly code: string;
  readonly amount?: string | undefined;
  readonly tip?: string | undefined;
}
/** A payment to a shop in another country, or at our own till, as far as it is. */
/**
 * Its dollars went straight to the partner, and no contract of ours holds them. `there`: they got there, and nobody has said more. `returning`: not paid, and they
 * are on their way back, until `backBy` where the partner says so. `kept`: not paid, and the shop's money lies with the partner in this person's name.
 */
export interface Straight {
  readonly dollars: 'there' | 'returning' | 'kept';
  readonly backBy: number | null;
}
export interface AbroadPaid {
  /** `till`: at our own, straight from the wallet and without a card. */
  readonly way: WayId | 'till';
  readonly state: SpendState;
  readonly straight?: Straight | undefined;
  /** Nothing can change it any more. */
  readonly final: boolean;
  readonly amount: string;
  /** Our part of it. Null: it can't be read. */
  readonly ours: string | null;
  /** What of it came out of savings. Left out: nothing did. */
  readonly savings?: string;
  readonly refunded: string;
  /** What a shop at our own till gave back of it, the first one first. Null: it can't be read right now. Left out: there is none to read. */
  readonly backs?: readonly { readonly amount: string; readonly at: number }[] | null;
  readonly shop: string;
  /** What the shop gets, as it is written: "THB 462.00". At our own till it gets the dollars, and this is what it was for. */
  readonly total: string;
  /** Paid with a card that this person shared with them: none of it left their own wallet. Left out: it did. */
  readonly sharedBy?: string;
  readonly at: number;
}
export interface AbroadCode {
  readonly code: string;
  readonly name: string;
  readonly country: string;
  readonly about: string;
  readonly currency: string;
  readonly amount: string | null;
}
/** Shops in other countries, paid straight from the person's own wallet. */
export interface AbroadPart {
  /** Null: nobody here can pay that shop. */
  shop(code: string): Promise<AbroadShop | null>;
  price(said: AbroadSaid): Promise<AbroadPrice>;
  /** Signs exactly this price, once. It throws only where it is certain that nothing left. */
  pay(
    id: string,
    said: AbroadSaid & { readonly shop: string; /** What they read comes out of savings. */ readonly savings?: string | undefined },
    price: AbroadPrice,
  ): Promise<void>;
  /** Null: there is no such payment. */
  look(id: string): Promise<AbroadPaid | null>;
  /** All that went out. `lost`: what was paid at our own till, or what came back from there, can't be read right now. */
  lately(): Promise<{ readonly paid: readonly (AbroadPaid & { readonly id: string })[]; readonly lost: boolean }>;
  codes(): Promise<readonly AbroadCode[]>;
}
/** A payment from their own wallet to a partner that is neither made nor back yet. */
export interface UnderWay {
  readonly id: string;
  readonly payee: string;
  readonly amount: string;
  /** `sending`: signed, and it may have left. `held`: it waits in our contract. `unclear`: nobody can see it right now. */
  readonly state: 'sending' | 'held' | 'unclear';
  /** From then on it comes back by itself. Null: nobody can say. */
  readonly until: number | null;
  readonly straight?: Straight | undefined;
}
/** A payment to a shop by its place in the room of paying, and when it was pressed. */
export interface LeftPay {
  readonly where: string;
  readonly at: number;
}
/** The last payment to a shop that was pressed here, until whoever pressed it has read how it ended. Nothing is sent by it. */
export interface LeftOpen {
  read(): LeftPay | null;
  /** Called before anything goes out. */
  pressed(where: string): void;
  /** They read its end, or it was refused. Another payment that was pressed since stays. */
  told(where: string): void;
}
export interface PayPart {
  leftOpen: LeftOpen;
  abroad: AbroadPart;
  /** In every way there is to pay from the wallet, not only at shops. */
  underWay(): Promise<readonly UnderWay[]>;
  bank: BankPart;
  ways(bill: TillBill): readonly ShopWay[];
  identify(text: string): PayTarget;
  tillReady(): Promise<boolean>;
  card: CardPart;
  scan(code: string): ShopCode | null;
  open(terms: Terms): Promise<TillBill>;
  look(id: string): Promise<TillBill>;
  confirm(terms: Terms, cardId: string): Promise<TillBill>;
}
