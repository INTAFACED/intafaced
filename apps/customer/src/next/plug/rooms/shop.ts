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
}
export interface ShopDay {
 /** False: nobody could say what came in. */
 checked:boolean;
 /** Null: it has no name yet, and sells nothing before that. */
 shop:Shop|null;
 /** The newest hundred. */
 sales:ShopSale[];
}
/** A shop that sells for rupiah. */
export interface ShopPart {
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 /** Opens it, or changes what customers read. Asked again, it stays the same shop. */
 open(shop:Pick<Shop,'name'|'city'>):Promise<void>;
 /** The same sale asked for again stays one sale with one code. */
 sell(sale:Pick<ShopSale,'id'|'minor'|'what'>):Promise<void>;
 /** Null: nobody takes rupiah here. */
 day():Promise<ShopDay|null>;
}
