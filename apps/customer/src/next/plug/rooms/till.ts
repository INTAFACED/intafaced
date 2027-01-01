import type { GetPaidPart } from './get-paid';

/** The till has no separate record of a payment. Both phones watch the same sale. */
export interface TillCards {
 offer(amount:string,shop:string):Promise<{id:string;tail:string}|null>;
 send(id:string,code:string,amount:string,action:'pay'|'back'):Promise<void>;
}
/** One sale in whole rupiah, and nothing of what the customer paid with. */
export interface RupiahSale {
 id:string;
 minor:string;
 what:string;
 /** The shop code that is paid once. */
 code:string;
 madeMs:string;
 arrivedMs:string|null;
 /** The same number that stands on the customer's receipt. */
 receipt:string|null;
}
export interface RupiahTill {
 /** The same sale asked for again stays one sale with one code. */
 sell(sale:Pick<RupiahSale,'id'|'minor'|'what'>):Promise<void>;
 /** The newest hundred. `checked` false: nobody could say what came in. Null: nobody takes rupiah here. */
 day():Promise<{checked:boolean;sales:RupiahSale[]}|null>;
}
export interface TillPart {
 readonly rupiah?: RupiahTill;
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 readonly sales: Pick<GetPaidPart, 'sale' | 'morning' | 'page' | 'urlOf' | 'make' | 'buy' | 'giveBack' | 'doing'> & {cards?:TillCards};
}
