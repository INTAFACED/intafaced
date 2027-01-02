import type { BillWait } from '../payday.ts';
import type { OfferHours } from './shop.ts';
export interface Destination {
 country:'DE'|'GB'|'US'|'ID';
 bank:string;
 account:string;
}
export interface BankPayee {
 id:string;
 name:string;
 country:Destination['country'];
 tail:string;
 currency:'GBP'|'EUR'|'USD'|'IDR';
}
export interface BankPrice {
 payee:string;
 currency:BankPayee['currency'];
 /** Recipient minor units, whole rupiah in the test directory. Debit and fee are USDC cents. */
 minor:string;
 debit:string;
 fee:'0';
}
/** What a shop gives them for the first bill they ever pay there. Cents. */
export interface FirstBill {
 cents:string;
 /** `waiting`: theirs from `atMs` on. `came`: back with them since then. `none`: the sale went back, and this with it. `owed`: the shop couldn't give it yet. */
 state:'waiting'|'came'|'none'|'owed';
 atMs:string|null;
}
/** A shop where they would be a new guest. `upTo`: the biggest bill it still holds for, in whole rupiah. */
export interface ShopOffer extends OfferHours {
 name:string;
 city:string;
 now:boolean;
 upTo:string;
}
interface Repeat {
 cadence:'once'|'weekly'|'monthly';
 times:string;
}
export interface BankPlan extends BankPrice,Repeat {
 /** For an existing bill use that exact id, amount and due time. For a new instruction keep one UUID through retries. */
 id:string;
 source:'new'|'bill';
 firstMs:string;
 timeZone?:string;
 nextMs?:string;
 /** The day printed on the invoice, independent of when the payment goes. */
 invoiceDueDay?:string;
 reference?:string;
 previousPayment?:string;
 previousInvoice?:string;
 billLabel?:string;
 /** At a shop's till: the code as it was scanned. */
 shopCode?:string;
 /** What they were warned of before they paid this shop: its `usual`. */
 warned?:string;
 /** The cents they read would come back to them. Changed meanwhile, nothing is paid. */
 back?:string;
 /** The bill that waited its day, which this pays. */
 waited?:string;
}
/** What stood on the page beside the price, when a shop or a bill is paid straight from their own wallet. */
export interface WalletRead {
 /** Who is paid. */
 shop:string;
 /** A bill: the account it goes to, by its country and last four characters. Not there at a till. */
 bill?:Pick<BankPayee,'country'|'tail'>;
 /** Cents of the price that stay with us. */
 ours:string;
 /** What the page said comes out of their savings in the same step. Left out: the wallet pays all of it. */
 savings?:string|undefined;
 /** The address of whoever pays the shop, as the price named it. Left out only where the dollars go straight: that address comes with the payment. */
 partner?:string|undefined;
 /** The page said that the dollars go straight to that partner. Then it gives an address for this payment alone, and signs it. */
 straight?:true|undefined;
}
export interface BankOrder extends BankPrice,Repeat {
 wait?:BillWait|undefined;
 id:string;
 plan:string;
 dueMs:string;
 monthly?:{day:string;timeZone:string;stopped:boolean;nextMs:string|null}|undefined;
 invoiceDueDay?:string|undefined;
 repeatedFrom?:string|undefined;
 billLabel?:string|undefined;
 /** The shop that was paid at its till. */
 shop?:string|undefined;
 /** It went straight from their own wallet, and Spending never had it. */
 fromWallet?:true|undefined;
 /** Its dollars went straight to the partner that pays the shop, and only that partner can send them back. */
 straight?:true|undefined;
 /** At `returning`: until when the partner says that they are back in the wallet. */
 backByMs?:string|undefined;
 /** The shop was paid, and that was taken back later. All of it is back at `returned`. */
 reversed?:true|undefined;
 /** Cents that came back after it was paid. */
 backCents?:string|undefined;
 /** Cents that the shop gave back and that aren't with them yet, and since when. */
 backOnWay?:{cents:string;sinceMs:string}|undefined;
 /** Cents that the shop asked to give back, and the partner hasn't answered. It can still refuse. */
 backAsked?:string|undefined;
 /** At a till: cents of `debit` that stayed with us. */
 ours?:string|undefined;
 /** And those that the partner asked beyond its own rate. Missing: nobody can say, and that isn't none. */
 theirs?:string|undefined;
 newGuest?:FirstBill|undefined;
 /** At a till: no answer for so long that they may pay another way. `elsewhere`: they say that they did. */
 inDoubt?:true|undefined;
 elsewhere?:true|undefined;
 /** The time to pay it ran out and nothing left. Never said of one that was skipped, stopped or may still have gone. */
 expired?:true|undefined;
 leftMs?:string|undefined;
 arrivedMs?:string|undefined;
 /** When the bank last said how this payment stands. Missing: nobody can say when. */
 heardMs?:string|undefined;
 reference?:string|undefined;
 pause?:string|undefined;
 leavesMs?:string|undefined;
 /** Too large to go to somebody new at once, out of their own wallet: nothing of it has left. `now`: the wallet may sign it, until then. */
 toSign?:{now:boolean;untilMs:string}|undefined;
 /** The bill that waited its day, which this is the payment of. */
 waited?:string|undefined;
 missing?:string|undefined;
 why?:'day'|undefined;
 number:string;
 stage:'waiting'|'reserved'|'cancelling'|'cancelled'|'submitting'|'accepted'|'on_way'|'arrived'|'stopped'|'returned'|'review'|'returning'|'kept';
}
export interface Receiving {
 account:string;
 reference:string;
 events:{id:string;cents:string;stage:'credited'|'recalled'|'missing'|'different'|'review'}[];
}
export interface BankHome {
 monthlyBills?:boolean|undefined;
 /** Nothing of theirs is in Spending, so a bill is paid from their own wallet or not at all. */
 onlyWallet?:boolean|undefined;
 unavailable?:boolean|undefined;
 receiving:Receiving|null;
 directory:(Destination&Pick<BankPayee,'name'|'currency'>)[];
 payees:BankPayee[];
 invoices?:{payee:string;plan:string}[]|undefined;
 orders:BankOrder[];
}
/** A shop as its till's code names it, read by the partner that pays it. */
export interface TillShop {
 payee:string;
 name:string;
 city:string;
 tail:string;
 /** The end of the number this shop is known by, where the code has another one. It may be a sticker put over the real one. */
 usual:string|null;
 /** Whole rupiah. Null: whoever pays types it. */
 minor:string|null;
 /** Whole rupiah the till adds to its bill, such as service. They are in `minor`. */
 charge:string|null;
 /** The code asks for a tip, so more than `minor` may be paid. */
 asksTip:boolean;
 /** The code is one bill. `taken`: somebody has paid it. `paid`: the number of this person's own payment of it. */
 once:boolean;
 taken:boolean;
 /** The shop called this code off. */
 closed:boolean;
 paid:string|null;
}
export interface BankPart {
 /** Null: nobody here can pay that shop. */
 shop(code:string):Promise<TillShop|null>;
 /** False: the partner that pays shops doesn't answer, so nobody scans. */
 shopsOpen():Promise<boolean>;
 /** No answer came and they paid another way: this payment is called off, or its dollars come back. */
 shopElsewhere(id:string):Promise<BankOrder>;
 /** Shops that give them something back for their first bill there. */
 shopOffers():Promise<ShopOffer[]>;
 /** Made-up shops to try it with, where there are any. */
 shopCodes():Promise<{name:string;about:string;minor:string|null;code:string}[]>;
receive():Promise<Receiving>;
 /** No test directory means no bank action should be offered. Null: nobody could say what there is, so it never reads as none. */
 home():Promise<BankHome|null>;
 save(details:Destination&{id:string;name:string}):Promise<{match:'exact'|'different'|'unknown';id:string|null}>;
 /** At a shop `ours` are the cents of it that stay with us, `theirs` those that the partner asks beyond its own rate, and `free` what is left this month without them for somebody who trades here. */
 quote(payee:string,minor:string,shopCode?:string):Promise<BankPrice&{preview?:{atMs:string;perDollar:string;dayLeft:string;nowLeft:string;missing?:string|undefined;leavesMs?:string|undefined;notNow?:true|undefined;why?:'rate'|'guest'|undefined;straight?:true|undefined;wallet?:string|undefined;ours?:string|undefined;theirs?:string|undefined;free?:string|undefined;back?:{cents:string;atMs:string}|undefined}|undefined}>;
 schedule(plan:BankPlan):Promise<BankOrder>;
 /** A bill too large to go from their own wallet at once. Nothing is signed: every device of theirs is told, and a day later it can be paid. */
 announce(plan:BankPlan):Promise<BankOrder>;
 /** A shop or a bill, paid straight from their own wallet: it signs once, and the dollars wait in our contract until the other side has its money. Done as soon as it is signed. */
 fromWallet(plan:BankPlan,read:WalletRead):Promise<void>;
 /** What of such a payment came out of savings. Null: nothing did. It throws while nobody can say. */
 savedPart(planId:string):Promise<string|null>;
 cancel(planId:string):Promise<BankOrder[]>;
 skipMonth?(planId:string,orderId:string):Promise<BankOrder[]>;
 orders():Promise<BankOrder[]>;
}
