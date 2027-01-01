/** What customers read before they pay, and the national number that the shop has for good. */
export interface Shop {
 name:string;
 city:string;
 number:string;
}
/** One sale in whole rupiah, and nothing of what the customer paid with. */
export interface ShopSale {
 id:string;
 minor:string;
 what:string;
 /** The shop code that is paid once. */
 code:string;
 madeMs:string;
 arrivedMs:string|null;
 /** The same number that stands on the customer's receipt. */
 receipt:string|null;
 /** The cashier who took it. Null: the owner. */
 by:string|null;
 /** A part of one bill: which, and how much the whole of it is. */
 split:Split|null;
 /** Called off: nobody can pay its code any more. */
 closed:boolean;
 /** Whole rupiah that went back. */
 refunded:string;
 refunds:GoneBack[];
}
/** Rupiah of one sale that go back. `checking`: nobody has said yet, and they count as gone until then. */
export interface GoneBack {
 id:string;
 sale:string;
 minor:string;
 state:'checking'|'done'|'refused';
 atMs:string|null;
}
export interface Split {
 id:string;
 minor:string;
}
/** Somebody who works at the till. */
export interface Cashier {
 id:string;
 name:string;
}
export interface ShopDay {
 /** False: nobody could say what came in. */
 checked:boolean;
 /** Null: it has no name yet, and sells nothing before that. */
 shop:Shop|null;
 /** The cashier this account works as now, who reads only what they sold. Null: whoever reads it is the owner. */
 me:string|null;
 /** The cashier's own link, while their shift runs. */ link?:string|null|undefined;
 staff:Cashier[];
 /** The newest hundred. */
 sales:ShopSale[];
}
/** A shop that sells for rupiah. */
export interface ShopPart {
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 /** Opens it, or changes what customers read. Asked again, it stays the same shop. */
 open(shop:Pick<Shop,'name'|'city'>):Promise<void>;
 /** The same sale asked for again stays one sale with one code. */
 sell(sale:Pick<ShopSale,'id'|'minor'|'what'>&{split?:Split}):Promise<void>;
 /** Calls off a code that nobody has paid. If somebody was quicker, the sale is paid. */
 cancel(id:string):Promise<void>;
 /** Only the owner. The same refund asked for again gives nothing back twice. */
 giveBack(refund:Pick<GoneBack,'id'|'sale'|'minor'>):Promise<GoneBack['state']>;
 /** The same cashier asked for again stays one. */
 hire(cashier:Cashier&{pin:string}):Promise<void>;
 /** They are out at once. */
 dismiss(id:string):Promise<void>;
 /** Begins a shift from the cashier's own account. */
 enter(staff:string,pin:string):Promise<void>;
 leave():Promise<void>;
 /** Null: nobody takes rupiah here. */
 day():Promise<ShopDay|null>;
}
