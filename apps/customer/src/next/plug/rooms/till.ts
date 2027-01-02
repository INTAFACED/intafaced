import type { GetPaidPart, Page } from './get-paid';
import type { ShopPart } from './shop';

/** The till has no separate record of a payment. Both phones watch the same sale. */
export interface TillChoice {id:string;tail:string;wallet?:boolean;version?:string;frozen?:boolean;limit?:'This costs more than your limit per purchase.'|'This would take you over your daily card limit.'|null;confirm?:boolean;/** What its owner calls it. */name?:string;/** For one purchase. */once?:boolean;/** The most that one purchase may cost, in dollars. */upTo?:string;/** Somebody else's, which pays so much more now by itself. Above it that person is asked. */shared?:{readonly by:string;readonly left:string}}
/** `none`: nobody was asked, or they said yes. */
export type OwnerSays={readonly is:'none'}|{readonly is:'waits'|'declined';readonly by:string};
export interface TillCards {
 walletOffer?(amount:string):Promise<readonly TillChoice[]>;
 /** `asked`: the owner of a shared card has the question, and nothing is paid before their yes. */
 payWalletCard?(page:Page,choice:TillChoice,confirmed:boolean):Promise<'taken'|'declined'|'unanswered'|'asked'>;
 /** What came of that question. `payment`: the one that stands at the till. Left out: the one that was just asked about. */
 heardOwner?(code:string,payment?:string):Promise<OwnerSays>;
 offer(amount:string,shop:string):Promise<TillChoice|null>;
 /** `unanswered`: it may or may not have got there. The same one again is safe: one sale is paid once, and goes back once. */
 send(id:string,code:string,amount:string,action:'pay'|'back'):Promise<'taken'|'declined'|'unanswered'>;
}
export interface TillPart {
  readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
  /** The same till with cashiers, a drawer and days, for whoever opens one. Missing: its service doesn't run. */
  readonly shop?: ShopPart | undefined;
  readonly sales: Pick<GetPaidPart, 'sale' | 'receipt' | 'wallet' | 'morning' | 'page' | 'urlOf' | 'make' | 'buy' | 'giveBack' | 'sendBack' | 'byHand' | 'cancelBack' | 'follow' | 'leaving' | 'inWallet' | 'leavesByItself' | 'change' | 'doing'> & {
    cards?: TillCards;
  };
}
