/**
 * A PROTECTED ACCOUNT: money at an address of its own on the chain, behind two keys. `plug.protected`, one optional field, shown in the account.
 *
 * The everyday wallet pays out of it within a limit the contract itself keeps. The main key does everything else. It is worked out of a passkey on one
 * device, best one they don't trade on, and it is kept nowhere. Friends (guardians) can together claim it for a new main key, and an heir can come
 * forward after a long silence. From a claim until it is settled nothing leaves the account, by any key. `here` is false wherever it is switched off, and then nobody is shown any of it.
 *
 * What it doesn't cover has to be said beside it: what lies in the everyday wallet itself, and money at the exchange.
 */
import type { Dec, Live, Refused, Time } from '../plug.ts';

/** Somebody by their address. `name` is what the person calls them, kept with their account and shown to nobody else. */
export interface Someone {
  readonly address: string;
  readonly name: string | null;
}
/** Whom a typed @name or address is. The account goes by the address, so whatever the name becomes later changes nothing about it. */
export interface Found {
  readonly who: Someone;
  /** The name isn't what it was for this person: said before they go on with it. Null: nothing is odd. */
  readonly odd: string | null;
}
/** A passkey on this very device that is a main key. Nothing here is secret. */
export interface MainKey {
  readonly address: string;
  /** Apple, Google or another keeper of passkeys can copy it to the person's other devices, and those hold the main key too then. */
  readonly copied: boolean;
  readonly made: Time;
}
export interface Coin {
  readonly asset: string;
  /** What the account holds. Null: it couldn't be read, which is never nothing. */
  readonly holds: Dec | null;
  /** In dollars. Null: no price, or nobody could read how much there is. */
  readonly worth: Dec | null;
  /** Our service counts one of it as one dollar. */
  readonly dollar?: true;
  /** The most a day out of it, all together and to any one address. */
  readonly aDay: Dec;
  readonly perPayee: Dec;
  /** What the everyday wallet can still pay today. */
  readonly left: Dec;
  /** Addresses with a limit of their own. */
  readonly caps: readonly { readonly payee: Someone; readonly aDay: Dec }[];
}
/** What a person or an app may take without asking, out of the day's limit that everybody shares. It ends by itself. */
export interface Allowance {
  readonly who: Someone;
  /** It is of one coin, and takes nothing of another. */
  readonly asset: string;
  readonly aDay: Dec;
  /** What is left of it in all. */
  readonly total: Dec;
  /** What goes now, with everything else that holds it. */
  readonly left: Dec;
  readonly until: Time;
  /** Only these are paid. None: any address. */
  readonly only: readonly Someone[];
}
/** What the main key asked for, or what happened. */
export type Deed =
  | { readonly what: 'pay'; readonly asset: string; readonly amount: Dec; readonly to: Someone }
  | { readonly what: 'limit'; readonly asset: string; readonly aDay: Dec; readonly perPayee: Dec }
  | { readonly what: 'cap'; readonly asset: string; readonly payee: Someone; readonly aDay: Dec }
  | { readonly what: 'guardians'; readonly guardians: readonly Someone[]; readonly need: number; readonly overrule: number }
  | { readonly what: 'heir'; readonly heir: Someone | null; /** Seconds. */ readonly silence: number }
  | { readonly what: 'main key'; readonly to: string }
  | { readonly what: 'leave'; readonly to: string }
  /** Something this app doesn't know. That it is there is said all the same. */
  | { readonly what: 'unknown' };
export type Happened =
  | (Deed & { readonly at: Time; readonly tx: string; readonly block?: number })
  | {
      readonly what:
        'made' | 'stopped' | 'stopped all' | 'allowed' | 'heir waits' | 'taken' | 'begun anew' | 'new key named' | 'asked' | 'everyday';
      /** `new key named`: whether the guardians did, and whether so many of them that the main key alone can't stop it. */
      readonly by?: 'guardians' | 'main key';
      readonly overrules?: boolean;
      /** `stopped`: so long the account still rests. */
      readonly until?: Time | null;
      /** `everyday`: the wallet, null for none. `stopped all`: the key that did it. `allowed`: whose allowance was given or ended. */
      readonly who?: string | null;
      readonly asked?: Deed;
      readonly at: Time;
      readonly tx: string;
      /** The block it is in, where the service says it. */
      readonly block?: number;
    };
export interface PaidIn {
  readonly asset: string;
  readonly amount: Dec;
  readonly from: string;
  readonly at: Time;
  readonly tx: string;
  readonly block: number;
}
export interface WaitingDeed {
  readonly id: string;
  readonly deed: Deed;
  /** From then on the main key can finish it, and until then it can be stopped. */
  readonly from: Time;
  readonly until: Time;
  /** When it was asked for. Absent: an older service, which doesn't say it. */
  readonly since?: Time;
  /** The friend who agreed to it, so that it can be done sooner. `from` says so already. */
  readonly agreed?: Someone;
}
export interface Account {
  readonly address: string;
  /** What the person calls it. One they inherited keeps the name of whoever left it to them. */
  readonly name: string | null;
  readonly network: string;
  readonly chainId: number;
  /** The network's own clock, which every wait is counted by. */
  readonly now: Time;
  /** The block all of this was read at. Absent: an older service, which doesn't say it. */
  readonly block?: number;
  /**
   * What this device holds of it. `wallet`: the wallet that is open here owns it itself, as after an inheritance. `wallet, closed`: the same, but that
   * wallet isn't open. `next`: the new key that is just coming in. `other`: a main key, but not the one of this account.
   */
  readonly key: 'main' | 'wallet' | 'wallet, closed' | 'next' | 'other' | null;
  /** Its everyday wallet is the one that is open here. */
  readonly everydayHere: boolean;
  readonly everyday: string | null;
  /** Until then the everyday wallet pays. Absent: until somebody ends it. */
  readonly everydayUntil?: Time;
  /** With such an end it pays only these coins, and none once it is over. */
  readonly everydayFor?: readonly string[];
  /** Given to others, the one that ends first before the others. Also those that ran out. Null: this service can't say. */
  readonly allowances: readonly Allowance[] | null;
  /** It is theirs, and our service doesn't watch it for them: they would hear of no claim. */
  readonly unwarned?: true;
  /** They showed our service the very key that owns it. Only then does a warning go to their devices with the app closed. */
  readonly proven?: true;
  /** Whatever gives the account its orders: a main key, or the wallet of whoever inherited it. */
  readonly owner: string;
  /** It is open whose this account is. Until then nothing leaves and nothing is set, by any key. Null: it isn't. */
  readonly restsUntil: Time | null;
  /** What was paid into it from `since` on, up to `block`, of these coins. Absent: the service doesn't say it. */
  readonly came?: { readonly since: Time; readonly assets: readonly string[]; readonly all: readonly PaidIn[] };
  readonly coins: readonly Coin[];
  /** In dollars, together. Null: a part of it isn't known. */
  readonly inside: Dec | null;
  /** The most that somebody with the everyday wallet can take today, in dollars. Null: a part of it isn't known. */
  readonly canTake: Dec | null;
  /** The same for somebody with the main key, who doesn't need an everyday wallet, before what waits for them counts. In dollars. */
  readonly byMainKey: { readonly today: Dec | null; readonly aDay: Dec | null };
  readonly guardians: readonly Someone[];
  /** So many claim it for a new key. The main key alone can stop that. */
  readonly need: number;
  /** So many together the main key alone can't stop: and so many that the others can't claim it first. Zero: it always has the last word, also in a thief's hand. */
  readonly overrule: number;
  /** So many of them it takes beside the main key to stop such a claim. */
  readonly stand: number;
  /** `opens`: they asked for it, and get it then. Null: nobody asked. */
  readonly heir: {
    readonly who: Someone;
    readonly from: Time;
    readonly silence: number;
    readonly opens: Time | null;
    /** Until then the everyday wallet shows that they are active, and after it the main key alone. Absent: it isn't known, or there is no such end. */
    readonly everydayShows?: Time;
  } | null;
  readonly next: {
    readonly key: string;
    readonly by: 'guardians' | 'main key';
    readonly from: Time;
    readonly until: Time;
    /** The main key alone can't stop it. */ readonly overrules: boolean;
    /** It is a key they made, here or on a device that has shown it for them. Else it is somebody else's, or nobody here can tell. */
    readonly yours: boolean;
  } | null;
  readonly waiting: readonly WaitingDeed[];
  /** The newest first. Not `whole`: older ones can be missing. */
  readonly happened: readonly Happened[];
  readonly whole: boolean;
}
/** An account of somebody else that names this person's wallet: as a guardian, as the heir, or for an allowance. */
export interface Helped {
  /** Whose it is, by the address of the account, as this person calls them. */
  readonly who: Someone;
  readonly guardian: boolean;
  readonly heir: boolean;
  /** What a wallet of theirs may take there. */
  readonly may: readonly Allowance[];
  readonly account: Account;
}
/** Before there is an account: what it would stand on. */
export interface Offer {
  readonly network: string;
  readonly chainId: number;
  /** Seconds. */
  readonly waits: {
    readonly slow: number;
    /** The same once one friend agrees, counted from the asking. Absent: nobody makes it shorter there. */
    readonly agreed?: number;
    readonly recovery: number;
    readonly appeal: number;
    readonly overrule: number;
    readonly silence: number;
    readonly notice: number;
    /** So long after the main key was last used the everyday wallet shows that they are active. Absent: always. */
    readonly key?: number;
  };
  readonly assets: readonly string[];
  /** The one of them that is a dollar there, which the daily limit stands on. Null: nobody has said which is. */
  readonly dollar: string | null;
  /** The wallet that would pay every day. Null: none is known on this device. */
  readonly everyday: string | null;
  /** Whether that wallet is open here, so that this very device can spend with it too. */
  readonly everydayHere: boolean;
  /** The wallet that is open here signs and can't send yet, so it pays for nothing and does nothing on the network. */
  readonly onlySigns?: true;
  /** Why nothing can begin with the wallet that is here: no account, no inheriting, no address to pay into, and it isn't named. Absent: it can. */
  readonly notYet?: Refused;
  /** Why nobody can ask for an account as its heir yet, though one can be named. Absent: they can. */
  readonly heirLater?: Refused;
  readonly device: 'can hold it' | 'can’t';
  /** Whether people are found by their @name here. Else only by an address. */
  readonly byName: boolean;
  /** So many dollars one press puts into the wallet that is open here, where the money isn't real. Absent: nobody gives any. */
  readonly walletFill?: Dec;
}
/** What somebody asks their guardians, as it stands in the link they get. With the key the account has now, it asks them to stand with that one. */
export interface Request {
  readonly chainId: number;
  readonly account: string;
  readonly newKey: string;
  /** Somebody else has the main key, so it takes enough guardians that it can't stop them. */
  readonly overrules: boolean;
  /** In seconds, by the network's clock: it is part of what is signed. */
  readonly until: number;
}
export interface Asked {
  readonly request: Request;
  /** `bring back`: a new key. `stand with`: the key it has now, against others who claimed it. */
  readonly for: 'bring back' | 'stand with';
  /** Twelve letters that both read to each other. */
  readonly letters: string;
  /** Who has the account now, and which claim on it this one would be. What somebody signs has to be for just these two. */
  readonly owner: string | null;
  readonly claim: string | null;
  readonly need: number;
  /** Who signed so far, by address. */
  readonly signed: readonly Someone[];
  /** `not one`: the wallet that is open here isn't a guardian of it. `no wallet`: none is open. */
  readonly me: 'can sign' | 'signed' | 'not one' | 'no wallet';
  /** Why nobody can sign it any more. `settled`: it was handed in, or the key it is for has the account and nobody claims it. */
  readonly over: 'too late' | 'answered' | 'settled' | null;
}

export interface LimitDraft {
  readonly asset: string;
  readonly aDay: Dec;
  readonly perPayee: Dec;
}
/** All that is set, said at once. */
export interface Settings {
  /** The everyday wallet. Null: none yet, for an heir, whose wallet owns it from then on, and for whoever comes back with a wallet that can't send. */
  readonly everyday: string | null;
  readonly limits: readonly LimitDraft[];
  readonly guardians: readonly Someone[];
  readonly need: number;
  /** More than `need`, and so many that the others are fewer than `need`, or zero: then the main key always has the last word. */
  readonly overrule: number;
  readonly heir: Someone | null;
  readonly silence: number;
}
/** What somebody typed of a set-up that isn't there yet. */
export interface Draft {
  readonly aDay: Dec;
  readonly guardians: readonly Someone[];
  readonly heir: Someone | null;
}
/** What is asked of an account that is there. It always says which one, because somebody can have several. */
type Of = { readonly account: string };
export type ProtectedOrder =
  | ({ do: 'protect' } & Settings)
  /** `slowly`: with the main key, more than the limit, after the wait. */
  | ({ do: 'pay'; asset: string; amount: Dec; to: string; slowly?: true } & Of)
  | ({ do: 'limit' } & LimitDraft & Of)
  | ({ do: 'cap'; asset: string; payee: Someone; aDay: Dec } & Of)
  | ({ do: 'guardians'; guardians: readonly Someone[]; need: number; overrule: number } & Of)
  | ({ do: 'heir'; heir: Someone | null; silence: number } & Of)
  /** Null: no wallet pays every day any more, at once. `ends`: it pays this coin alone, and only until then. */
  | ({ do: 'everyday'; wallet: string | null; ends?: { readonly asset: string; readonly until: Time } } & Of)
  /** At once, because it shares the day's limit. One that is there already has these terms from then on. */
  | ({ do: 'allow'; who: Someone; asset: string; aDay: Dec; total: Dec; until: Time; only: readonly Someone[] } & Of)
  | ({ do: 'end allowance'; who: Someone; asset: string } & Of)
  /** Out of somebody else's account, with the wallet that is open here and has an allowance there. */
  | ({ do: 'draw'; asset: string; amount: Dec; to: string } & Of)
  /** The second time, once the wait is over. */
  | ({ do: 'finish'; id: string } & Of)
  /** One thing that waits at a friend's account can be done sooner: with the wallet that is open here, which is one of their friends. */
  | ({ do: 'agree'; id: string } & Of)
  /** Voids everything that waits, and ends a claim. One that overrules the main key only with the guardians who signed what `ask` made. */
  | ({ do: 'stop' } & Of)
  /** The one stop, on the network itself: the everyday wallet and every allowance end, and all that waits is void. Either key can do it. A claim that the main key alone can't stop goes on. */
  /** `by`: the everyday wallet signs it, also where the main key is here. It ends the same, but for a claim of friends, and asks for no face. */
  | ({ do: 'stop all'; by?: 'everyday wallet' } & Of)
  | ({ do: 'alive' } & Of)
  /** The whole account, at its address, to a wallet of any kind. Nothing protects it after that. */
  | ({ do: 'leave'; to: string } & Of)
  /** The guardians' signatures on what this device asked them go in, for its new key. */
  | ({ do: 'bring back' } & Of)
  /** The new key, or the heir after the notice, takes it. Nothing from before counts any more, so all is said again. */
  | ({ do: 'take'; as: 'new key' | 'heir' } & Of & Settings)
  /** To a main key of one's own on another device, which then says `accept`. What was set stays, but for the everyday wallet. */
  | ({ do: 'move key'; to: string } & Of)
  | ({ do: 'accept' } & Of)
  /** The heir asks for it. After the notice they `take` it. */
  | ({ do: 'inherit' } & Of);

declare const sealedProtected: unique symbol;
export interface ProtectedReviewed {
  readonly [sealedProtected]: true;
  readonly order: ProtectedOrder;
  /** Whose hand it needs: a face or a finger on this device, or the everyday wallet. */
  readonly signs: 'main key' | 'everyday wallet';
  /** The most the network takes for it, in its own coin. */
  readonly fee: { readonly asset: string; readonly amount: Dec };
  /** What the everyday wallet gives the main key of that coin. `first`: it has too little for this one. Else it is filled up afterwards, if that wallet can. */
  readonly gift: { readonly asset: string; readonly amount: Dec; readonly first: boolean } | null;
  /** What this choice of guardians can do for the person and against them, with its numbers. It stands above the button. Null: nothing about it changes. */
  readonly means: string | null;
  /** Seconds until it counts, after this press and before a second one. Null: at once. */
  readonly waits: number | null;
  /** Something they confirmed before hasn't gone through yet, and a stop takes its place. */
  readonly instead?: true;
  /** The same thing was asked of a wallet that they brought, and it gave no answer. Its request can still be open there, beside this one. */
  readonly open?: true;
  readonly until: Time;
}
export type ProtectedOutcome =
  | { result: 'done'; words: string }
  /** It may have gone through. The account reads itself again and shows it. */
  | { result: 'unanswered'; words: string }
  | { result: 'refused'; code: string; words: string };

export interface Protected {
  /** Whether it is offered at all. */
  readonly here: Live<boolean>;
  /** Why it isn't, in words for a person. Null: it is, or nobody is signed in. */
  readonly shut?: Live<string | null>;
  readonly offer: Live<Offer>;
  /** Theirs: the one they made, and any they inherited. The one that this device can do the most with comes first. */
  readonly accounts: Live<readonly Account[]>;
  /** Asks now which accounts there are and what lies in them. */
  again(): void;
  /**
   * Those they said are theirs on a page that brings them back, while nothing shows it: no key, no wallet. What stands in one is public, so this says
   * nothing about whose it is. They are for those pages alone, in no list of their money and in no sum.
   */
  readonly looked: Live<readonly Account[]>;
  /** The accounts of others that are on their list or name them. Neither friend nor heir: it only is on the list. */
  readonly helps: Live<readonly Helped[]>;
  readonly key: Live<MainKey | null>;
  /** What the main key on this device has for the network's fee. Without it nothing can be stopped, so it is said before it is needed. */
  readonly fuel: Live<{ readonly asset: string; readonly has: Dec; readonly low: boolean }>;
  /**
   * It stays on this device until the account is there. Each friend's address is fetched out of another app, and a phone may start this page anew
   * meanwhile. Null: nothing was typed.
   */
  readonly draft: Live<Draft | null>;
  keep(draft: Draft): void;
  /** Somebody by their @name, or by an address that is typed by hand. */
  find(typed: string): Promise<Found | Refused>;
  /** Asks the device twice, and only a key that comes back the same is kept. */
  makeKey(): Promise<MainKey | Refused>;
  /** One that is on this device already, though this browser doesn't remember it. */
  findKey(): Promise<MainKey | Refused>;
  review(order: ProtectedOrder): Promise<ProtectedReviewed | Refused>;
  /** The same review twice is one press. */
  send(reviewed: ProtectedReviewed, step?: (words: string) => void): Promise<ProtectedOutcome>;
  /** True as soon as the network has what this review sends, before it is in a block: from then on the page may go. False: nobody can say that it does. */
  out(reviewed: ProtectedReviewed): Promise<boolean>;
  /** Fills the wallet that is open here up to `walletFill` of the offer. Pressed twice it gives once. */
  fill(): Promise<true | Refused>;
  /** Read anew right before dollars are sent in: true, or why they would end with somebody else, or that nobody can say. */
  takesIn(account: string): Promise<true | Refused>;
  /** Somebody who lost everything says which account it was. It is among `looked` until something shows that it is theirs. */
  follow(address: string): Promise<true | Refused>;
  /** Switches our warnings on for an account of theirs that is `unwarned`. A wallet or key that our service doesn't know signs once whose it is. */
  warn(address: string): Promise<true | Refused>;
  /** Takes an account that isn't theirs off their list. They hear no more of it, and what they send there counts as a payment from then on. */
  drop(address: string): Promise<true | Refused>;
  /** Somebody told this person that they are a guardian or the heir of this account. It is kept only if it really names a wallet of theirs. */
  help(address: string, name: string): Promise<true | Refused>;
  /**
   * A new key that is on this device asks the guardians to bring its owner back, and the main key asks them to stand with it. `lost`: nobody has the
   * old key, so fewer guardians and a shorter wait do. `taken`: somebody else has it, and could stop those few.
   */
  ask(account: string, old: 'lost' | 'taken'): Promise<Request | Refused>;
  /**
   * What the main key on this device asked for, the last one for each account. Also what this browser forgot, once a friend has signed it. `old`: that
   * couldn't be read, so it is only what this browser remembers, and one can be missing.
   */
  readonly mine: Live<readonly Request[]>;
  asked(request: Request): Live<Asked>;
  /** A guardian signs with the wallet that is open here, and only for what they were shown: if anything of it has changed since, nothing is signed. */
  vouch(seen: Asked): Promise<ProtectedOutcome>;
}
