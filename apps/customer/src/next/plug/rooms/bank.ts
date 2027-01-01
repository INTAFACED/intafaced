import type { BillWait } from '../payday.ts';
import type { OfferHours } from './shop.ts';
export interface Destination {
  country: 'DE' | 'GB' | 'US' | 'ID';
  bank: string;
  account: string;
}
export interface BankPayee {
  id: string;
  name: string;
  country: Destination['country'];
  tail: string;
  currency: 'GBP' | 'EUR' | 'USD' | 'IDR';
}
export interface BankPrice {
  payee: string;
  currency: BankPayee['currency'];
  /** Recipient minor units, whole rupiah in the test directory. Debit and fee are USDC cents. */
  minor: string;
  debit: string;
  fee: '0';
}
/** What a shop gives them for the first bill they ever pay there. Cents. */
export interface FirstBill {
  cents: string;
  /** `waiting`: theirs from `atMs` on. `came`: in their Spending since then. `none`: the sale went back, and this with it. `owed`: the shop couldn't give it yet. */
  state: 'waiting' | 'came' | 'none' | 'owed';
  atMs: string | null;
}
/** A shop where they would be a new guest. `upTo`: the biggest bill it still holds for, in whole rupiah. */
export interface ShopOffer extends OfferHours {
  name: string;
  city: string;
  now: boolean;
  upTo: string;
}
interface Repeat {
  cadence: 'once' | 'weekly' | 'monthly';
  times: string;
}
export interface BankPlan extends BankPrice, Repeat {
  /** For an existing bill use that exact id, amount and due time. For a new instruction keep one UUID through retries. */
  id: string;
  source: 'new' | 'bill';
  firstMs: string;
  timeZone?: string;
  nextMs?: string;
  /** The day printed on the invoice, independent of when the payment goes. */
  invoiceDueDay?: string;
  reference?: string;
  previousPayment?: string;
  previousInvoice?: string;
  billLabel?: string;
  /** At a shop's till: the code as it was scanned. */
  shopCode?: string;
  /** What they were warned of before they paid this shop: its `usual`. */
  warned?: string;
  /** The cents they read would come back to them. Changed meanwhile, nothing is paid. */
  back?: string;
}
export interface BankOrder extends BankPrice, Repeat {
  wait?: BillWait | undefined;
  id: string;
  plan: string;
  dueMs: string;
  monthly?: { day: string; timeZone: string; stopped: boolean; nextMs: string | null } | undefined;
  invoiceDueDay?: string | undefined;
  repeatedFrom?: string | undefined;
  billLabel?: string | undefined;
  /** The shop that was paid at its till. */
  shop?: string | undefined;
  /** Cents that came back after it was paid. */
  backCents?: string | undefined;
  /** At a till: cents of `debit` that stayed with us. */
  ours?: string | undefined;
  newGuest?: FirstBill | undefined;
  /** At a till: no answer for so long that they may pay another way. `elsewhere`: they say that they did. */
  inDoubt?: true | undefined;
  elsewhere?: true | undefined;
  /** The time to pay it ran out and nothing left. Never said of one that was skipped, stopped or may still have gone. */
  expired?: true | undefined;
  leftMs?: string | undefined;
  arrivedMs?: string | undefined;
  reference?: string | undefined;
  pause?: string | undefined;
  leavesMs?: string | undefined;
  missing?: string | undefined;
  why?: 'day' | undefined;
  number: string;
  stage:
    | 'waiting'
    | 'reserved'
    | 'cancelling'
    | 'cancelled'
    | 'submitting'
    | 'accepted'
    | 'on_way'
    | 'arrived'
    | 'stopped'
    | 'returned'
    | 'review';
}
export interface Receiving {
  account: string;
  reference: string;
  events: { id: string; cents: string; stage: 'credited' | 'recalled' | 'missing' | 'different' | 'review' }[];
}
export interface BankHome {
  monthlyBills?: boolean | undefined;
  unavailable?: boolean | undefined;
  receiving: Receiving | null;
  directory: (Destination & Pick<BankPayee, 'name' | 'currency'>)[];
  payees: BankPayee[];
  invoices?: { payee: string; plan: string }[] | undefined;
  orders: BankOrder[];
}
/** A shop as its till's code names it, read by the partner that pays it. */
export interface TillShop {
  payee: string;
  name: string;
  city: string;
  tail: string;
  /** The end of the number this shop is known by, where the code has another one. It may be a sticker put over the real one. */
  usual: string | null;
  /** Whole rupiah. Null: whoever pays types it. */
  minor: string | null;
  /** Whole rupiah the till adds to its bill, such as service. They are in `minor`. */
  charge: string | null;
  /** The code asks for a tip, so more than `minor` may be paid. */
  asksTip: boolean;
  /** The code is one bill. `taken`: somebody has paid it. `paid`: the number of this person's own payment of it. */
  once: boolean;
  taken: boolean;
  /** The shop called this code off. */
  closed: boolean;
  paid: string | null;
}
export interface BankPart {
  /** Null: nobody here can pay that shop. */
  shop(code: string): Promise<TillShop | null>;
  /** False: the partner that pays shops doesn't answer, so nobody scans. */
  shopsOpen(): Promise<boolean>;
  /** No answer came and they paid another way: this payment is called off, or its dollars come back. */
  shopElsewhere(id: string): Promise<BankOrder>;
  /** Shops that give them something back for their first bill there. */
  shopOffers(): Promise<ShopOffer[]>;
  /** Made-up shops to try it with, where there are any. */
  shopCodes(): Promise<{ name: string; about: string; minor: string | null; code: string }[]>;
  receive(): Promise<Receiving>;
  /** No test directory means no bank action should be offered. Null: nobody could say what there is, so it never reads as none. */
  home(): Promise<BankHome | null>;
  save(details: Destination & { id: string; name: string }): Promise<{ match: 'exact' | 'different' | 'unknown'; id: string | null }>;
  /** At a shop `ours` are the cents of it that stay with us, and `free` what is left this month without them for somebody who trades here. */
  quote(
    payee: string,
    minor: string,
    shopCode?: string,
  ): Promise<
    BankPrice & {
      preview?:
        | {
            atMs: string;
            perDollar: string;
            dayLeft: string;
            nowLeft: string;
            missing?: string | undefined;
            leavesMs?: string | undefined;
            notNow?: true | undefined;
            ours?: string | undefined;
            free?: string | undefined;
            back?: { cents: string; atMs: string } | undefined;
          }
        | undefined;
    }
  >;
  schedule(plan: BankPlan): Promise<BankOrder>;
  cancel(planId: string): Promise<BankOrder[]>;
  skipMonth?(planId: string, orderId: string): Promise<BankOrder[]>;
  orders(): Promise<BankOrder[]>;
}
