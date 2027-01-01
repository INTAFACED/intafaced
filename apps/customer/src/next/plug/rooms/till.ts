import type { GetPaidPart } from './get-paid';
import type { ShopPart } from './shop';

/** The till has no separate record of a payment. Both phones watch the same sale. */
export interface TillCards {
 offer(amount:string,shop:string):Promise<{id:string;tail:string}|null>;
 /** `unanswered`: it may or may not have got there. The same one again is safe: one sale is paid once, and goes back once. */
 send(id:string,code:string,amount:string,action:'pay'|'back'):Promise<'taken'|'declined'|'unanswered'>;
}
export interface TillPart {
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 /** The same till with cashiers, a drawer and days, for whoever opens one. Missing: its service doesn't run. */
 readonly shop?: ShopPart | undefined;
 readonly sales: Pick<GetPaidPart, 'sale' | 'morning' | 'page' | 'urlOf' | 'make' | 'buy' | 'giveBack' | 'doing'> & {cards?:TillCards};
}
