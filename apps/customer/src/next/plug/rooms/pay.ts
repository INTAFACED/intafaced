import type { BankPart, Destination } from './bank.ts';
import type { CardPart } from './card.ts';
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
export interface PayPart {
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
