import type { Live } from '../../plug.ts';

/** What customers read before they pay, and the national number that the shop has for good. */
export interface Shop {
 name:string;
 city:string;
 number:string;
}
/** One sale, in whole rupiah or in cents, and nothing of what the customer paid with. */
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
 /** In dollars: somebody is paying it (`busy`), and then it is in and could still be taken back (`received`). */ onWay?:'busy'|'received'|null|undefined;
 /** In dollars: a payment was refused, and until then nobody can pay this code. */ refusedUntilMs?:string|null|undefined;
 /** In dollars: what the owner has signed to give back, in cents, until the guest has it. */ backAgreed?:string|null|undefined;
 /** In rupiah: somebody has said yes to this code. Only with `arrivedMs` it is paid. */ paying?:boolean|undefined;
 /** In rupiah, of the last payment for it. `missed`: it never got here, and the code can be paid again. `reversed`: it was paid, and taken back later. */ unpaid?:'missed'|'reversed'|null|undefined;
 /** In rupiah, with `unpaid: 'reversed'`: what the partner took back, which is all that the shop hadn't given back of it by then. */ reversed?:{minor:string;atMs:string}|null|undefined;
 /** Nothing of it can go back to the guest from here, so the shop gives it back in cash. Known before anybody pays. */ cashBack?:boolean|undefined;
 /** What went back. */
 refunded:string;
 refunds:GoneBack[];
 /** Paid in cash, which never came from the partner: it is never added to what did. */ cash?:CashIs|undefined;
 /** For a manager: so much of it they can give back now. Missing: the owner gives it. */ upTo?:string|undefined;
}
/** What the owner lets managers give back without them: of one sale, and together in 24 hours. `used`: how much of that they did. */
export interface Limits {
 one:string;
 day:string;
 used:string;
}
/** `given`: what the customer handed over. `waits`: it is kept here, and the shop hasn't answered yet. `why`: it isn't in the book, and somebody has to say what now. */
export interface CashIs {
 given:string;
 waits?:true|undefined;
 why?:string|undefined;
}
/** One sale in cash, as whoever took it wrote it down. `staff`: the cashier, missing for the owner. */
export interface CashTaken {
 id:string;
 minor:string;
 what:string;
 given:string;
 split?:Split|undefined;
 staff?:string|undefined;
}
/** It stays in this browser until the shop's own list has it. */
export interface CashKept extends CashTaken {
 atMs:string;
 /** When the shop wrote it down. */ doneMs?:number|undefined;
 why?:string|undefined;
}
/** The drawer that is open now. `last`: its newest line, which a count names so that no sale slips in beside it. */
export interface Drawer {
 openedMs:string;
 openedBy:string|null;
 last:string;
 countedMs:string|null;
}
export interface Counted {
 id:string;
 counted:string;
 last:string;
 staff?:string|undefined;
}
interface Hands {
 by:string|null;
 minor:string;
}
/** The cash of one day. `off`: what the counts found more, or below zero less, than the book said. `has`: what lies there by the book. */
export interface DrawerDay {
 openedMs:string;
 openedBy:string|null;
 float:string;
 sales:string;
 gross:string;
 back:string;
 off:string;
 has:string;
 /** `hands`: who took how much since the count before it. */
 counts:{atMs:string;by:string|null;counted:string;off:string;hands:Hands[]}[];
 since:Hands[];
 last:string;
}
/** Rupiah of one sale that go back, and count as gone until they are refused. `checking`: the guest hasn't got it yet. `onWayMs`: since then it is sure to come.
 * `by`: the manager who gave it, null for the owner. `asked`: who had asked for it. */
export interface GoneBack {
 id:string;
 sale:string;
 minor:string;
 state:'checking'|'done'|'refused';
 atMs:string|null;
 onWayMs?:string|undefined;
 by?:string|null|undefined;
 asked?:string|null|undefined;
}
/** What somebody at the till wants to have given back. Whoever gives it uses this `id` as the refund's own. `no`: declined. `agreed`: the owner signed a refund in dollars that leaves once the sale is final. `mine`: whoever reads it has asked. */
export interface RefundAsk {
 id:string;
 sale:string;
 minor:string;
 by:string;
 atMs:string;
 no:boolean;
 agreed?:boolean|undefined;
 mine?:boolean|undefined;
}
/** The same on Home, over both shops of one person. */
export interface RefundAsked extends RefundAsk {
 till?:'usd'|undefined;
}
export interface Split {
 id:string;
 minor:string;
}
/** What came and went in whole rupiah. `no` and `closedMs` null: since the last close. */
export interface BookDay {
 no:string|null;
 closedMs:string|null;
 sales:string;
 gross:string;
 fee:string;
 back:string;
 /** What new guests cost. */ guests?:string|null|undefined;
 /** What the partner took back of sales, of this day or an earlier one. */ reversed?:string|undefined;
 net:string;
 /** Null: no drawer was open. */ cash?:DrawerDay|null|undefined;
 /** The manager who closed it. Null: the owner, or nobody yet. */ by?:string|null|undefined;
}
/** One amount that went back. `by`: the manager who gave it, null for the owner. `asked`: who had asked for it. `reversed`: nobody gave it, the partner took the
 * sale back, whose number is `of`. */
export interface Gave {
 id:string;
 atMs:string;
 minor:string;
 cash:boolean;
 what:string;
 by:string|null;
 asked:string|null;
 reversed?:boolean|undefined;
 of?:string|null|undefined;
}
/** One payment, refund or reversal that the partner's statement has otherwise than the shop's book. Null: that side doesn't have it. */
export interface Gap {
 receipt:string;
 ours:string|null;
 theirs:string|null;
 reversed?:boolean|undefined;
}
export interface Book {
 open:BookDay;
 /** Null: the partner doesn't say. Empty: every rupiah is explained. */
 gaps:Gap[]|null;
 /** On its way back and in no day yet: the day waits for it. */ going?:string|null|undefined;
 days:BookDay[];
 /** What went back within seven days, the newest first. */ gave?:Gave[]|null|undefined;
 /** All the rupiah that lie with the partner for this shop. */ held?:string|null|undefined;
}
/** When a shop gives something for new guests, by its own clock. `from` and `to` the same: all day. */
export interface OfferHours {
 from:string;
 to:string;
 /** Minutes ahead of UTC. */
 zone:'420'|'480'|'540';
}
/** `most` and `spent`: whole rupiah within seven days. */
export interface GuestOffer extends OfferHours {
 on:boolean;
 most:string;
 spent:string;
}
/** Somebody's first bill here, and nothing of who it was. `waiting`: the shop gives its part at `takenMs`. `none`: the bill went back. `owed`: the bank didn't take it yet. */
export interface NewGuest {
 receipt:string;
 atMs:string;
 minor:string;
 cost:string;
 state:'waiting'|'taken'|'none'|'owed';
 takenMs:string;
}
export interface Guests {
 /** Null: never set. */
 offer:GuestOffer|null;
 /** The newest first. */
 guests:NewGuest[];
}
/** Somebody who works at the till. `manages`: they run it while the owner is away. */
export interface Cashier {
 id:string;
 name:string;
 manages?:boolean|undefined;
}
export interface ShopDay {
 /** False: nobody could say what came in. */
 checked:boolean;
 /** Server time of this reading. Without it a till can show receipts but cannot tell which to announce. */
 nowMs?:string|undefined;
 /** Null: it has no name yet, and sells nothing before that. */
 shop:Shop|null;
 /** Whom this account works as now. Null: whoever reads it is the owner. */
 me:string|null;
 /** With `me`: a manager, who reads every sale. Else a cashier, who reads only what they sold. */ manages?:boolean|undefined;
 /** The cashier's own link, while their shift runs. */ link?:string|null|undefined;
 /** Whom they can let go: everybody for the owner, the cashiers for a manager. */
 staff:Cashier[];
 /** All the rupiah that lie with the partner for this shop. Null: only the owner reads it. */ held?:string|null|undefined;
 /** The newest hundred with a code, and the newest hundred in cash. */
 sales:ShopSale[];
 /** What waits for an answer, the newest first. A cashier reads their own, and everybody a no to their own. */ asks?:RefundAsk[]|null|undefined;
 /** Null: none is open. Undefined: this shop's service takes no cash yet. */ drawer?:Drawer|null|undefined;
 /** Null: the owner has set none, so managers give nothing back. */ limits?:Limits|null|undefined;
}
/** A shop: one that is paid in rupiah, or one that is paid in dollars. Every `minor` is whole rupiah in the first and cents in the second. */
export interface ShopPart {
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 /** Opens it, or changes what customers read. Asked again, it stays the same shop. */
 open(shop:Pick<Shop,'name'|'city'>):Promise<void>;
 /** The same sale asked for again stays one sale with one code. */
 sell(sale:Pick<ShopSale,'id'|'minor'|'what'>&{split?:Split}):Promise<void>;
 /** Calls off a code that nobody has paid. If somebody was quicker, the sale is paid. */
 cancel(id:string):Promise<{paid:boolean}>;
 /** Opens the drawer with what lies in it. */
 openDrawer(drawer:Omit<Counted,'last'>):Promise<void>;
 /** Kept in this browser before it is sent, so it is written down once whatever the connection does. */
 takeCash(sale:CashTaken):Promise<void>;
 /** What is kept here and not yet in the shop's own list. */
 readonly kept:Live<readonly CashKept[]>;
 /** Sends one again that the shop refused, or leaves it out of the book for good. */
 settle(id:string,how:'again'|'leave out'):Promise<void>;
 /** Whether the drawer fits the book. What doesn't is only written down once they are `sure`. */
 count(count:Counted&{sure:boolean}):Promise<boolean>;
 /** The owner, or a manager within the owner's limits. The same refund asked for again gives nothing back twice. */
 giveBack(refund:Pick<GoneBack,'id'|'sale'|'minor'>):Promise<GoneBack['state']>;
 /** Only a cashier or a manager, and nothing moves. The same ask made again stays one. */
 askBack(ask:Pick<RefundAsk,'id'|'sale'|'minor'>):Promise<void>;
 /** The owner's no to it, or a manager's. */
 sayNo(id:string):Promise<void>;
 /** The same cashier asked for again stays one. */
 hire(cashier:Cashier&{pin:string}):Promise<void>;
 /** Makes somebody a manager, or a cashier again. Only the owner. */
 role(id:string,role:'cashier'|'manager'):Promise<void>;
 /** How much managers give back without the owner. Null: nothing any more. Only the owner. */
 limits(most:Pick<Limits,'one'|'day'>|null):Promise<void>;
 /** They are out at once. */
 dismiss(id:string):Promise<void>;
 /** Begins a shift from the cashier's own account. */
 enter(staff:string,pin:string):Promise<void>;
 leave():Promise<void>;
 /** What the owner gives for new guests, and who came. */
 guests():Promise<Guests>;
 /** Counts from the next bill on. Switched off, it keeps what it promised before. */
 offer(set:OfferHours&Pick<GuestOffer,'on'|'most'>):Promise<void>;
 /** The shop's book, and the days that are closed. Not for a cashier. */
 book():Promise<Book>;
 /** Closes what came since the last close. The same number is the same day. */
 closeDay(id:string,drawer?:Pick<Counted,'counted'|'last'>):Promise<Book>;
 /** One closed day, or the month that somebody is in now or was in before, for a spreadsheet. */
 file(of:{day:string}|{month:'this'|'last'},shop:string):Promise<{name:string;type:string;text:string}>;
 /** Null: nobody takes rupiah here. */
 day():Promise<ShopDay|null>;
}
