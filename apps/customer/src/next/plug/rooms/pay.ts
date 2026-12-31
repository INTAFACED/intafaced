import type { CardPart } from './card.ts';
export interface Terms {
  id: string;
  shop: string;
  category: string;
  minor: string;
}
export interface TillBill extends Terms {
  state: 'open' | 'checking' | 'paid' | 'review' | 'declined' | 'expired';
  mine: boolean;
  seller: boolean;
  cardId: string | null;
}
export interface ShopCode {
  scheme: string;
  currency: string;
  name: string | null;
  amount: string | null;
}
export interface PayPart {
  card: CardPart;
  scan(code: string): ShopCode | null;
  open(terms: Terms): Promise<TillBill>;
  look(id: string): Promise<TillBill>;
  confirm(terms: Terms, cardId: string): Promise<TillBill>;
}
