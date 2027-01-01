import type { BillWait } from '../payday.ts';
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
 leftMs?:string|undefined;
 arrivedMs?:string|undefined;
 reference?:string|undefined;
 pause?:string|undefined;
 leavesMs?:string|undefined;
 missing?:string|undefined;
 why?:'day'|undefined;
 number:string;
 stage:'waiting'|'reserved'|'cancelling'|'cancelled'|'submitting'|'accepted'|'on_way'|'arrived'|'stopped'|'returned'|'review';
}
export interface Receiving {
 account:string;
 reference:string;
 events:{id:string;cents:string;stage:'credited'|'recalled'|'missing'|'different'|'review'}[];
}
export interface BankHome {
 monthlyBills?:boolean|undefined;
 unavailable?:boolean|undefined;
 receiving:Receiving|null;
 directory:(Destination&Pick<BankPayee,'name'|'currency'>)[];
 payees:BankPayee[];
 invoices?:{payee:string;plan:string}[]|undefined;
 orders:BankOrder[];
}
export interface BankPart {
receive():Promise<Receiving>;
 /** No test directory means no bank action should be offered. Null: nobody could say what there is, so it never reads as none. */
 home():Promise<BankHome|null>;
 save(details:Destination&{id:string;name:string}):Promise<{match:'exact'|'different'|'unknown';id:string|null}>;
 quote(payee:string,minor:string):Promise<BankPrice&{preview?:{atMs:string;perDollar:string;dayLeft:string;nowLeft:string;missing?:string|undefined;leavesMs?:string|undefined}|undefined}>;
 schedule(plan:BankPlan):Promise<BankOrder>;
 cancel(planId:string):Promise<BankOrder[]>;
 skipMonth?(planId:string,orderId:string):Promise<BankOrder[]>;
 orders():Promise<BankOrder[]>;
}
