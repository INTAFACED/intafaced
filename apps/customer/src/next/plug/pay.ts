/**
 * PEOPLE PAYING PEOPLE: money to somebody by the handle they chose in this app, asking for it, sharing a bill, repeating a payment, and a link that
 * whoever has it collects. `plug.pay`, one optional field. Sending to an address stays where it is (`plug.money`).
 *
 * What moves money goes the way of every other move: seen once (`review`), confirmed once (`send`), sent once. Sending the same review again is the
 * same payment, so a lost answer is asked for again and never doubled. Asking moves nothing, so it is one press; pressed twice it is one ask.
 */
import type { Dec, Live, Refused, Time } from '../plug.ts';

export interface Payee {
  /** What they are called now, without the @. */
  handle: string;
  /** What they were called when money last went between the two, when that is something else. Said before the press. */
  was: string | null;
  /** Another person has this handle now than the one they had to do with under it. */
  other?: true;
  /** Goes back with the payment or the request: it says that the change above was read. */
  saw?: string;
  /** Nothing can arrive at theirs yet. A link reaches them all the same. */
  noWallet?: true;
  lastPaid: Time | null;
  /** When they last paid this person. */
  lastGot?: Time;
}

export type Every = 'day' | 'week' | 'month';
/** What moves money, now or by itself later. `amount` is what they get. `opened`: when its form was opened, so one form is one payment. */
export type PayDraft =
  /** `supplier`: a shop pays for an invoice, and its till lists it. */
  | { do: 'pay'; assistantJob?: string; to: Payee; amount: Dec; note?: string; supplier?: true; opened: Time }
  | { do: 'repeat'; to: Payee; amount: Dec; note?: string; every: Every; times: number; opened: Time }
  | { do: 'link'; amount: Dec; note?: string; days: number; opened: Time }
  /** Pays what somebody asked for. */
  | { do: 'answer'; item: string };
/** One person is a request, several are a bill that is shared. */
export interface AskDraft {
  from: readonly { who: Payee; amount: Dec }[];
  /** All of it. What the shares leave of it is the part of whoever asks. */
  total: Dec;
  note?: string;
  opened: Time;
}
/** Why it can't be done now, where it belongs, or what somebody should know. */
export interface PayProblem {
  field: 'amount' | 'to' | 'account';
  words: string;
  weight: 'stops' | 'warns';
}

declare const sealedPay: unique symbol;
export interface PayReviewed {
  readonly [sealedPay]: true;
  readonly id: string;
  readonly draft: PayDraft;
  /** Who gets it. Null: whoever opens the link, or somebody who has no name of their own right now: then `once` says what they were called. */
  readonly to: Payee | null;
  readonly once?: string;
  /** Of one payment, exactly what leaves and what arrives. */
  readonly amount: Dec;
  /** The name of the wallet they brought that pays it, and that asks for their yes itself. Left out: the one we made. */
  readonly from?: string;
  readonly note: string | null;
  /** Null: nobody knows it, and the screen says so. */
  readonly fee: Dec | null;
  /** In dollars, what there is to pay with and what is left after all of it. Null: it couldn't be read. */
  readonly have: { before: Dec; after: Dec } | null;
  /** What comes out of their savings for it, because the wallet alone lacks it, and what is left in each after it. Left out: nothing does. */
  readonly saved?: { readonly out: Dec; readonly cash: Dec; readonly earning: Dec };
  /** What has to be agreed to by name first, such as a payee who is called something else now. */
  readonly must: readonly { id: string; words: string }[];
  /**
   * Payments to the same person that may still go out, and one of the same amount that has just reached them. The screen shows them before anything is
   * signed, and going on takes `'pay anyway'`. `send` looks once more, and refuses with `next.one_is_open` when another one has come up since.
   */
  readonly open: readonly PayItem[];
  /** Repeats that bring the same person the same amount. It is good to know, and nothing has to be agreed to. */
  readonly runs?: readonly PayItem[];
  /**
   * It goes to another wallet than the one this friend was last paid at: the end of both. `here`: this browser knows that one, and they were paid from
   * another device since. Left out: it is the same one, or they were never paid.
   */
  readonly otherWallet?: { readonly was: string; readonly is: string; readonly here?: true };
  /** They ask for it, and at least as much has reached them from a wallet of this person since. It pays nothing by itself. */
  readonly sentAlready?: { readonly amount: Dec; readonly at: Time };
  /** For a repeated one: each time it goes, and what it comes to. */
  readonly times?: readonly Time[];
  readonly total?: Dec;
  /** For a link: until when it can be collected. For a payment: when nobody can take it any more if it didn't go. */
  readonly ends: Time;
  /** How often their own wallet will ask. Zero: the wallet INTAFACED made for them asks once for all of it. */
  readonly asks: number;
  readonly until: Time;
}
/** `item`: go on there, it says where the money is. */
export type PayOutcome =
  | { result: 'accepted'; item: string }
  | { result: 'refused'; code: string; words: string }
  /**
   * Nobody knows yet, and `item` says so until its service does, also after a reload. Sending the review again asks what became of it before anything else.
   * Null: the press broke off, so there is no page that could say it, and it is never told as a no.
   */
  | { result: 'unanswered'; item: string | null; words: string };

export type PayState =
  /** Signed for a time that hasn't come. */
  | 'planned'
  | 'on its way'
  /** It is there. `final` says whether anything can still change that. */
  | 'arrived'
  /** Nobody can say right now, so nothing is concluded. */
  | 'unsure'
  /** Asked to stop, and until that is certain it can still be paid. */
  | 'stopping'
  | 'stopped'
  /** It didn't go, and it can't any more. */
  | 'never left'
  /** It was due while their account was frozen, and it never goes by itself. Until `ends` they can pay it now (`finish`), or leave it. */
  | 'not paid'
  /**
   * Nothing has left, because the service hasn't got it. `ends` says until when the first try can still come in. Null: it can't, the door turned it
   * away. The only state in which trying it again is offered, and that is always the same payment.
   */
  | 'not there'
  | 'asked'
  | 'said no'
  | 'taken back'
  /** A link nobody collected yet, one that somebody is collecting, one that goes back, and one that is back. */
  | 'waits'
  | 'collecting'
  | 'going back'
  | 'collected'
  | 'back'
  | 'runs'
  | 'ended';
/** `hurry`: the very same payment with a higher network fee, in the place of the one that waits, so only one of the two can arrive. `drop`: puts one away that the service has no signature for. If one came in meanwhile, it stays. `yes`: opens the review of paying it. `again`: `Pay.again`. `finish`: opens the review of the same payment, that was made on another device or kept back in a freeze. `no for good`: they can't ask this person again. */
export type PayAct = 'yes' | 'no' | 'no for good' | 'remind' | 'take back' | 'stop' | 'again' | 'finish' | 'drop' | 'hurry';
/** One thing between people, from the first second to the last. */
export interface PayItem {
  id: string;
  kind: 'payment' | 'ask' | 'bill' | 'repeat' | 'link';
  /** `out`: from this person, the money or the request. */
  way: 'in' | 'out';
  /** Null: a bill, a link nobody collected, or somebody whose name can't be read. */
  who: Payee | null;
  /** What they were called, where `who` is null because somebody else has that name now. It stays between the two, and the other one sees nothing of it. */
  once?: string;
  /** For a bill: all of it. For a repeat: each time. */
  amount: Dec;
  note: string | null;
  /** They paid a supplier of their shop with it. */
  supplier?: true;
  at: Time;
  /** For a collected link: when it was. Not known: it isn't there. */
  collectedAt?: Time;
  state: PayState;
  /** Nothing can change it any more. */
  final: boolean;
  /** Pressed in this browser, and the page went before it was signed. So nothing of it was sent, and nothing can come of it. */
  cut?: true;
  /**
   * Why it isn't on its way although it is signed. `frozen`: its time hasn't come, and they have frozen their account. `left_before_freeze`: it was handed
   * to the network before that, and can still arrive.
   */
  waits: 'money' | 'service' | 'frozen' | 'left_before_freeze' | null;
  /** The network's fee rose after it went out, so it lies there. `offered`: `hurry` helps. `asked`: they pressed, and it is being done. */
  slow?: 'offered' | 'asked';
  /** It didn't go because their account was frozen, whatever became of it since. */
  heldBack?: true;
  /** With `heldBack`: it wasn't a freeze. The wallet that signed it was disconnected before it went, so this one never goes, and a new payment takes its place. */
  heldFor?: 'wallet';
  /** Its amount is already kept in the wallet for it: what there is to pay with leaves it out, and paying this one needs nothing beside it. */
  setAside?: true;
  /** Why it was turned down after they had confirmed it. Nothing of it was sent, and it never goes by itself. */
  refused?: string;
  /** While it stops: how many minutes that usually takes on this network, from the network itself. Not known: it isn't there. */
  settles?: number;
  /** Until when: an ask can be paid, a link can be collected. */
  ends: Time | null;
  /** What this person can do about it now. A screen offers these and works out nothing itself. */
  may: readonly PayAct[];
  /** For an ask of theirs: how often it was said again, and when it can be next. */
  reminded?: { times: number; next: Time | null };
  /** Its page on the network's own record. */
  proof: string | null;
  /** For a bill: one for each person, their own part, and what came in. */
  parts?: readonly PayItem[];
  mine?: Dec;
  got?: Dec;
  every?: Every;
  /** For a repeat: each time, in order, `at` the day it is due. `came`: when it arrived. One that a freeze kept back is an item of its own as well, with this `id`. */
  each?: readonly { id: string; at: Time; state: PayState; final?: boolean; came?: Time; proof?: string; waits?: 'frozen'; heldBack?: true }[];
  /** For a link that can still be collected, in the browser it was made in. Null: it was made in another one, and only that one has it. */
  url?: string | null;
}

/** How far they can raise their limit for 24 hours, a day after they ask, and the one that waits already. `waits.day` null: none at all. */
export interface Raise {
  to: Dec;
  waits: { day: Dec | null; from: Time } | null;
}
export interface PayNow {
  /** In dollars, what can go now. Null: it couldn't be read. */
  most: Dec | null;
  /** So much of it lies in their savings, and is back in the wallet before the payment goes. Left out: none. Null: some, and nobody can say how much of it can come, so `most` is without it. */
  saved?: Dec | null;
  /** A shop or a bill can take what the wallet lacks out of `saved` in the very step that pays it. Left out: it has to be back in the wallet first. */
  beside?: true;
  /** `on`: they take in what comes into the wallet above what it keeps, so a part of it may lie in `saved` a moment later. `reading`: nobody has said yet whether there are any. Left out: there are none. */
  savings?: 'on' | 'reading';
  /** Savings bring the wallet back up to `to` by themselves once it has less than half of that, and never move less than `least`. Left out: they don't, or nobody has said so. */
  refills?: { to: Dec; least: Dec };
  /** Signed away in links and payments that are due, and still in the wallet. `most` is without it. Left out: nothing is. */
  promised?: Dec;
  /** What their limit for 24 hours lets go now, whatever the wallet has, and when more of it fits. `limit`: the whole of it, where the service says it. `later`: what fits after `more`, each how much more; left out, nothing does. Left out: nobody has said that there is one. */
  today?: {
    left: Dec;
    limit?: Dec;
    /** It is the one everybody begins with: they set none of their own. */
    everybodys?: true;
    more: { from: Time; amount: Dec } | null;
    later?: readonly { from: Time; amount: Dec }[];
    raise?: Raise;
    /** A payment that was signed and never sent still counts in it: this much, until shortly after `until`, or sooner once they leave it. Left out: none does. */
    unsent?: { amount: Dec; until: Time };
  };
  /** They stopped payments from their wallet, so nothing goes before they let them go again. Left out: nobody has said so. */
  stopped?: true;
  /** The name of the open wallet, where it is one they brought: `most` is what lies in it, and it signs what is paid by name. Left out: it is ours, or none is open. */
  brought?: string;
  /** That one isn't connected any more, or it is locked: `cant` says so, and both ways on are the steps of `Who.next`. Left out: it is open, or ours pays. */
  shut?: true;
  /** Why that one pays nobody, said before they start. Left out: it can. */
  cant?: string;
  /** That one isn't connected to their account yet, so the first payment asks it for that first: one signature more. */
  connects?: true;
  /** With `brought`: what the wallet we made could pay, once it is the open one. Left out: nobody can say. */
  ours?: Dec;
  /** Payments are paused for everybody: not one of a shop, a bill or a pass goes before that is over, whatever pays it. Left out: nobody has said so. */
  halted?: true;
  /**
   * What holds money back from everybody else, in the words the form uses: that limit, or that stop. No more than `left` goes to others. Between their own
   * places it moves all the same: that is counted by nothing and stopped by neither. Left out: nothing does.
   */
  keeps?: { left: Dec; words: string };
  /** The network its dollars lie on. Those on another one can't be paid by name. */
  chainId?: number;
  /** An address is paid the same way, without the network's coin. Left out: only who has a name here. */
  addresses?: true;
  /** Why nothing can go now. Null: it can. */
  off: string | null;
  /** That is because it can't be reached, and nobody stopped it: what there is may go again in a moment. Left out: it isn't. */
  away?: true;
  /** Its links aren't switched on, so the screen doesn't offer one. */
  links: boolean;
}
/** The link this page was opened with. */
export interface PayCame {
  /** Null: whoever has the link can read it, and it isn't there or it is over. */
  item: PayItem | null;
  from: Payee | null;
  words: string | null;
  can: boolean;
  /** Nothing is left to do with it here, so it is shown once: `Pay.shown`. */
  over?: true;
}
/** A wallet they brought shows a question and waits for their yes. `older`: one that nobody here waits for any more stands before it. */
export interface PayAsking {
  readonly name: string;
  readonly older: boolean;
  /** They went back from it. It still stands in that wallet, and a yes to it does nothing. */
  readonly left?: true;
  /** Going back doesn't end it: only a no in that wallet does, as for what it sends to the network by itself. */
  readonly stays?: true;
}
export interface Pay {
  /** Null: no wallet of theirs is asked for anything. */
  asking?: Live<PayAsking | null>;
  /** They left the room that asked a wallet they brought for a payment. A yes that comes later is thrown away. */
  leaveAsked?(): void;
  /** Whether its service runs. Until it does a screen looks complete without it: no empty place, no press that leads nowhere. */
  here: Live<boolean>;
  now: Live<PayNow>;
  /** Who they paid or asked, or who paid or asked them, the last one first. */
  people: Live<readonly Payee[]>;
  /** By the whole handle. Null: nobody is called that. Each one counts against a daily number, so ask once somebody is done typing. */
  find(handle: string): Promise<Payee | null | Refused>;
  /** All of it, the newest first. */
  items: Live<readonly PayItem[]>;
  /**
   * Made on another device, or here before a sign-out, and not signed as far as the service knows. Not among `items`, because somebody may have only looked
   * at it. A list shows it too: whoever confirmed it and got no answer would otherwise find nothing and pay again.
   */
  elsewhere: Live<readonly PayItem[]>;
  /** The transactions of what is there and could still be undone by the network, for whoever tells of the same money from another list. */
  undoable?: Live<readonly string[]>;
  /** What is wrong with it from what is known this moment. Cheap: ask on every key press. */
  look(draft: PayDraft): readonly PayProblem[];
  review(draft: PayDraft): Promise<PayReviewed | Refused>;
  /** They went back from that review. What nobody confirmed is dropped at the service too, and what may have been confirmed stays. */
  leave(draft: PayDraft): void;
  send(reviewed: PayReviewed, agreed: readonly string[]): Promise<PayOutcome>;
  /** For what isn't there: the same request once more, with the signature it already has. It asks what became of the first one before it goes out. */
  again(item: string): Promise<PayOutcome>;
  ask(draft: AskDraft): Promise<PayOutcome>;
  act(item: string, what: Exclude<PayAct, 'yes' | 'again' | 'finish'>): Promise<{ ok: true } | Refused>;
  /** Null: this page wasn't opened with one. */
  came: Live<PayCame | null>;
  collect(): Promise<PayOutcome>;
  /** Puts the link away. */
  forget(): void;
  /** It was read, and nothing is left to do with it: it stays for this page, and another page load doesn't open it again. */
  shown(): void;
  /** Money that came from another place of theirs is in the wallet: asks for `now` at once, and not at its next turn. */
  reread(): void;
}
