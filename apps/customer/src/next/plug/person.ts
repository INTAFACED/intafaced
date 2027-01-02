/**
 * THE PERSON: the door, the first minutes and the account. The part of the plug that isn't about trading.
 *
 * A screen reads `Live` answers and gives orders with `do`. Three rules hold everywhere:
 *
 * 1. **No secret is ever in something you can read.** A password or a code goes in with an order and is forgotten. A new key,
 *    the authenticator's setup code and recovery codes come out once, as a `Secret`, in the answer to the order that made
 *    them, and nowhere else. Session tokens, tickets and approvals never come here at all.
 * 2. **An order that needs proof answers `asks`.** Draw one sheet for that and use it for every order: it says what the person
 *    is confirming and which proofs are good. The proof belongs to that one order and works once.
 * 3. **`before` says what an order takes away, or why it can't be done.** Show it before the press, never after.
 */
import type { AssistantInvite, AssistantDecision, AssistantJob, AssistantReply } from '@intafaced/contracts/identity-assistant-procedures';
import type { Dec, Live, MarketId, Refused, Time } from '../plug.ts';
import type { Letters } from './letters.ts';

// ---------------------------------------------------------------- answers

/**
 * Something shown once. `show` gives the text until `forget`, or until the person leaves; after that it is null for good.
 * It hides itself from logs, storage and JSON. Don't copy the text into state: call `show` where you draw it.
 */
export interface Secret {
  readonly name: string; // "API key", "Signing secret", "Recovery codes"
  /** One line, or one for each recovery code. */
  show(): readonly string[] | null;
  copy(): Promise<boolean>;
  forget(): void;
}

/** A way to prove that it's really you. One of those offered is enough. */
export type Proof =
  | 'passkey'
  | 'authenticator'
  | 'recovery code'
  | 'password'
  | 'mailed code'
  | 'texted code'
  | 'wallet'
  | 'new authenticator'
  | 'new password';

/** "First show that it's you." It belongs to one order, and changes nothing until it is answered. */
export interface Ask {
  readonly id: string;
  /** What is being confirmed, in words: "Remove the passkey on Pixel 9". Always show it. */
  readonly words: string;
  readonly good: readonly Proof[];
  /** Where a code went, partly hidden: "n•••@mail.com". */
  readonly sentTo?: string;
  /** When a new code can be asked for. */
  readonly againAt?: Time;
  readonly until: Time;
  /** Only while setting up an authenticator: the code to scan (`otpauth://…`) and to type. */
  readonly setup?: Secret;
  /** A second proof that belongs to the same press: the code of the authenticator that is being replaced. */
  readonly also?: 'authenticator' | 'recovery code';
  /** Why it is asked once more: the code after it didn't fit, and that used the first proof up; or the new password wasn't good enough. Say it with the ask. */
  readonly because?: string;
  /** The first proof was right and another is still missing. Say it with the ask: without a word, the same empty field looks like a code that failed. */
  readonly next?: string;
  /** Practice only: what to type here. The live engine never fills it. */
  readonly tip?: string;
}

export type Answer =
  /** `once` holds what is shown one time. The person has to say that they kept it before you let it go. */
  | {
      result: 'done';
      words: string;
      once?: readonly Secret[];
      /** The name that others see from now on. */ named?: string;
      /** An address outside the app that they open next, by their own press. */ opens?: string;
    }
  | { result: 'asks'; ask: Ask }
  /** Nothing changed. `field` is where to say it, `until` is when it may be tried again. */
  | { result: 'refused'; code: string; words: string; field?: Field; until?: Time }
  /** It may have happened. The lists read themselves again and show the truth; don't send it twice. */
  | { result: 'unanswered'; words: string };

export type Field =
  | 'name'
  | 'code'
  | 'password'
  | 'now'
  | 'legal name'
  | 'born'
  | 'country'
  | 'province'
  | 'nationality'
  | 'us person'
  | 'handle'
  | 'email'
  | 'phone'
  | 'label'
  | 'addresses'
  | 'ends'
  | 'allows'
  | 'reason';

/** What an order takes away, before it is given. Cheap: ask while drawing. */
export interface Before {
  /** Why it can't be done now; null when it can. A last way in, for example. */
  refused: string | null;
  /** What weighs more than all the rest, so it stands first and apart. `first`: what would spare them it, where that can be done now. It is never a condition. */
  warns?: { words: string; first?: 'add passkey' };
  /** Everything else it does: "Signs out your 2 other devices". */
  takes: readonly string[];
}

// ---------------------------------------------------------------- the door

/** Where somebody stands at the door. It survives closing the sheet, not closing the tab. */
export type Door =
  /** `said`: why they are out again, when they didn't leave themselves. Always show it: it can mean that someone else had their session. */
  | { at: 'outside'; invite: Invite | null; said?: string }
  /**
   * Came in by a link from one of our mails. The engine took the token out of the address: no screen ever sees it, and it
   * isn't in the history. Nothing happens until the person presses, because mail programs open links by themselves.
   */
  | { at: 'link'; for: 'prove email' | 'freeze' | 'new password' | 'get back in'; words: string; dead: string | null }
  /** Typing a name. `back` is where they were: they land there again. `said`: why they are here again, such as a step that ran out. */
  | {
      at: 'name';
      invite: Invite | null;
      back: string | null;
      said?: string;
      /** What is said is good news. */ good?: true;
      /** A freeze signed this device out. */ ended?: 'freeze';
    }
  /** The same words for a new and a known address: never say which it is. */
  | { at: 'code'; sentTo: string; againAt: Time; until: Time; tip?: string }
  | { at: 'password'; name: string }
  /** Asked for a new password. The same words whether or not the account exists. */
  | { at: 'new password'; sentTo: string; againAt: Time; until: Time | null; tip?: string }
  /** Who they are is proved, and a code is on its way: with it the wait begins, after which the authenticator is removed. `waits`: how long, "3 days". */
  | { at: 'second step reset'; sentTo: string; until: Time; waits: string | null }
  /** The authenticator and its recovery codes are removed at `until`, unless somebody who is signed in stops it. `told`: every address that heard of it. */
  | { at: 'second step waits'; until: Time; told: readonly string[]; words: string }
  | { at: 'second step'; good: readonly Proof[]; until: Time; tip?: string }
  /** A device never used before. A code by mail or text, or a yes on a device that is already in. */
  | { at: 'new device'; sentTo: string | null; until: Time; tip?: string }
  /**
   * A new person, whose address is proved. The rules come with the step, so that a screen makes up none of them: `password` says what one must
   * have, for whoever wants one. `minAge` is null where our service says it only in its answer.
   */
  | {
      at: 'about you';
      email: string;
      countries: readonly { code: string; name: string; provinces?: readonly { code: string; name: string }[] }[];
      here: string | null;
      password: string;
      minAge: number | null;
      invite: Invite | null;
    }
  /** Too many tries. */
  | { at: 'locked'; words: string; until: Time }
  /** The right person, and the account isn't open. `limits` says why and what helps. */
  | { at: 'stopped'; words: string; limits: readonly Limit[] }
  /**
   * Signed in. `new` goes on to the first minutes; `codesLeft` when a recovery code was just spent. `limits`: the account isn't
   * wholly open, for example because they froze it. Show that before anything else.
   */
  | { at: 'in'; new: boolean; back: string | null; codesLeft?: number; limits?: readonly Limit[] };

export interface Invite {
  from: string | null;
  state: 'good' | 'used' | 'ended' | 'unknown' | 'unread';
  words: string;
}

export type DoorOrder =
  /** `help`: they came for a page that helps them back in, so nobody is signed in by it, and whoever is signed in already may use it too. */
  /** `fresh`: they came to make an account. A code that they asked for on the other page, to sign in, is given up then, and the other way round. */
  | { do: 'open'; back?: string; invite?: string; help?: boolean; fresh?: boolean }
  /** Gives up, or goes on into the product when they are in. Only closing the sheet needs no order. */
  | { do: 'leave' }
  /** One step. `out`: all of it is given up, also a code that went out, for whoever needs another way in. */
  | { do: 'step back'; out?: boolean }
  /** An e-mail address, a phone number or a handle. */
  | { do: 'send a code'; to: string; fresh?: boolean }
  | { do: 'send it again' }
  | { do: 'enter the code'; code: string }
  | { do: 'use a password'; name: string; password: string }
  | { do: 'use a passkey'; name: string }
  | { do: 'use a wallet' }
  | { do: 'second step'; with: Proof; code?: string }
  /** `born` as somebody types it: "24 12 1990". `usPerson` null: they haven't said, and nobody takes that for a no. */
  | {
      do: 'tell about you';
      legalName: string;
      born: string;
      country: string;
      province?: string;
      nationality: string;
      usPerson: boolean | null;
      /** Left out: they chose none, and sign in with a mailed code. */
      password?: string;
    }
  /** Always the same answer, whether or not the account exists. */
  | { do: 'forgot password'; email: string }
  | { do: 'set a new password'; code: string; password: string }
  | { do: 'forgot handle'; email: string }
  /** The phone with the authenticator is gone. Everyone on the account is told, and there is a wait. Without a password it asks for a passkey. */
  | { do: 'lost my second step'; name: string; password?: string }
  /** The press on `link`. A password only when the link is for a new one. */
  | { do: 'use the link'; password?: string }
  /** For somebody who can't come in because we froze the account. Without a password it asks for a passkey. */
  | { do: 'appeal'; name: string; password?: string; words: string }
  /** A person reads it and answers by mail. */
  | { do: 'write to us'; email: string; words: string };

// ---------------------------------------------------------------- the first minutes

export interface First {
  /** Null: not made yet. It is the person's own wallet, and we never hold its key. */
  wallet: { address: string; kind: 'ours' | 'theirs'; backedUp: boolean } | null;
  /** The first dollars on the test network. `at` is when that stage began. */
  gift: { amount: Dec; asset: string; stage: 'sent' | 'confirming' | 'here' | 'trying again' | 'failed' | 'unknown'; at: Time } | null;
  /** In order, and only what is really open. Gone when all of it is done. */
  steps: readonly { what: 'account' | 'wallet' | 'dollars' | 'first trade' | 'second step' | 'back up'; words: string; done: boolean }[];
}

/** The way back into a wallet whose passkey is lost. They can stop it from every device until it is done. */
export interface WayBack {
  asked: Time;
  /** From then on the code can be mailed. */ due: Time;
  /** After this it begins anew. */ ends: Time;
  /**
   * How far this page is. `code`: one was mailed, to `sentTo`. `passkey`: the code was right, and only the new passkey is missing.
   * `earlier`: that one is there, and the ones before it may still open the wallet.
   */
  step: 'waits' | 'due' | 'code' | 'passkey' | 'earlier';
  sentTo: string | null;
}

/** The wallets this person can trade from here. Which one is theirs to use only they say: the page never picks between two that aren't ours. */
export interface Wallets {
  /** The one INTAFACED made with them; null: none yet. We never hold its key. */
  made: {
    address: string;
    /** Who keeps it, by name; null: nobody to name, such as on a test network. */ keptBy: string | null;
    /** What opens it, also on a device that never had it. */ opens: 'passkey' | 'sign-in';
    /** A second way back to it that can be had now. */ backup: readonly ('key' | 'second passkey')[];
    /** What opens it after this device is lost. `nothing`: then it is gone. `unknown`: whether its one passkey has a copy, nobody said. */
    outlives: 'sign-in' | 'second passkey' | 'copied passkey' | 'mail' | 'key' | 'nothing' | 'unknown';
    /** A mailed code lets them back in after a wait. `on`: to this address, mostly hidden. Null: that isn't offered. Left out: not read, or only while the card is open. */
    mail?: { on: string } | { to: string; waitSeconds: number } | null;
    /** Somebody who is signed in as them asked for that. Null: nobody did. Left out: not read, or there is no such way. */
    back?: WayBack | null;
    backedUp: Time | null;
    /** When it was made. */ since: Time;
    /** What it can still confirm this month, how many times beside that it can still end something, and when all of it is back. Null: there is no such limit. */
    left?: { more: number; ends: number; again: Time } | null;
  } | null;
  /** Theirs opens only with its passkey, and one that opens with their sign-in can be made beside it. */
  second?: true;
  /** What will open one that is made now; `no`: why none can be. */
  make: { opens: 'passkey' | 'sign-in' } | { no: string };
  /** What this browser can sign with. `ours`: the one we made; no other wallet can call itself that. */
  here: readonly { id: string; name: string; picture: string | null; ours: boolean; used: boolean }[];
  /** The address they trade from now. Null: no wallet is open. */
  used: string | null;
}

// ---------------------------------------------------------------- who I am, and what I may do

export interface Me {
  id: string; // to copy, for support
  handle: string;
  /** How often the handle can still change; null when there is no limit. */
  handleChanges: number | null;
  /** Others can find this person by their handle. */
  findable: boolean;
  name: string | null;
  /** Partly hidden. */
  email: { shown: string; proved: boolean } | null;
  phone: { shown: string; proved: boolean } | null;
  /** Who brought this person; null: nobody. `until`: how long that can still be said. */
  invitedBy: { handle: string | null; until: Time | null } | null;
  since: Time;
}

export type May = 'sign in' | 'trade' | 'withdraw' | 'close positions' | 'make a key' | 'change sign-in' | 'add an address';

/** One reason why this person can't do something, and the way out of it. */
export interface Limit {
  kind: 'you froze it' | 'we froze it' | 'closed' | 'security lock' | 'no trading' | 'checks' | 'email not proved' | 'one feature';
  /** Why, in the words our service stored. The same words in every room. */
  words: string;
  since: Time | null;
  stops: readonly May[];
  /** Who can end it. `from` is when; null when that isn't known. `order` is the next step, when there is one. */
  out: { by: 'you' | 'us' | 'nobody'; words: string; from: Time | null; order: PersonOrder | null };
}

/** The only answer to "may I?". `Who.blocked` says the first of these that stops trading. */
export interface Standing {
  is: 'open' | 'limited' | 'frozen' | 'closing' | 'closed';
  limits: readonly Limit[];
  may: readonly May[];
  /** One at a time. */
  appeal: { state: 'waiting' | 'lifted' | 'upheld'; words: string; at: Time } | null;
  /** Null: it doesn't close. Undefined: that is still being read. */
  closing: { on: Time } | null | undefined;
  /** Somebody got in. What is still to be looked at, one by one, until all of it is done. */
  brokenInto: {
    since: Time;
    ended: { devices: number; keys: number };
    todo: readonly { what: 'password' | 'second step' | 'devices' | 'keys' | 'addresses'; words: string; done: Time | null }[];
    /** What they told us about stolen money. */
    told: readonly { at: Time; words: string }[];
  } | null;
}

// ---------------------------------------------------------------- security

/** A way to sign in or to confirm. */
export interface WayIn {
  id: string;
  kind: 'password' | 'mailed code' | 'texted code' | 'passkey' | 'authenticator' | 'wallet';
  words: string; // "Pixel 9", "0x3f…a21c"
  added: Time | null;
  /** What it is good for. `second step` also confirms changes and money out. */
  for: readonly ('sign in' | 'second step')[];
}
/**
 * Whether every change to signing in is refused. `by`: whose lock it is, `us` for Support and null where nobody could say. `until`: when it ends by itself,
 * once its owner asked for that. `unread` is never the same as `open`.
 */
export type SignInLock = { is: 'open' | 'loading' | 'unread' } | { is: 'locked'; by: 'you' | 'us' | null; until: Time | null };
export interface Security {
  ways: readonly WayIn[];
  /** They could lift a freeze of their own. Without it only Support can. */
  canUnfreeze: boolean;
  /** Null: no authenticator, so there are none. */
  recoveryCodesLeft: number | null;
  /** In our real mails, so that a false one stands out. Only here, never at the door. */
  mailWord: string | null;
  /** On: signing in with a password or a mailed code asks for the passkey too. Without it a passkey is only one more way in. */
  asksForPasskey: boolean;
  /** On: a device that was never here has to answer a mailed code first. Not every place has it on, so never say it without reading it. */
  knowsDevices: boolean;
  lock: SignInLock;
  /** Signed out after this many seconds without use. `range` is what may be chosen. */
  idle: { seconds: number | null; range: { from: number; to: number } };
  /** A second step is being reset. If it wasn't you, stop it. */
  reset: { until: Time } | null;
  /** What to do next, the most useful first, with the reason. Empty: all good. */
  open: readonly { words: string; why: string; order: PersonOrder['do'] }[];
}

/** Every device that is signed in or trusted, once. */
export interface Device {
  id: string;
  name: string; // "Chrome on a Mac"
  /** This one. It is signed out by leaving, not from the list. */
  here: boolean;
  signedIn: boolean;
  /** Until when it may sign in without a code; null when it has to ask each time. */
  trustedUntil: Time | null;
  used: Time;
  country: string | null;
  /** Came in and nobody said yet "that was me". Show it loudly. */
  unseen: boolean;
}
export interface Devices {
  list: readonly Device[];
  /** Standing at the door now and asking to be let in. */
  waiting: readonly { id: string; name: string; at: Time; until: Time }[];
}
/** What happened to the account, newest first, also when one of our people looked at it. */
export interface Happened {
  id: string;
  at: Time;
  words: string;
  by: 'you' | 'us' | 'system';
  device: string | null;
}

/**
 * "What could somebody do who has this one thing of mine?" Worked out from everything above, the only answer to that question.
 * `gets` holds only what nothing else stops; `stops` names what stands in the way of the rest.
 */
export type Gain = 'see' | 'trade' | 'change sign-in' | 'send';
export interface Reach {
  /** The way in, the device or the key it is about. */
  id: string;
  of: 'password' | 'mail' | 'phone' | 'passkey' | 'authenticator' | 'wallet' | 'device' | 'key';
  words: string; // "Your password", "Firefox on Windows"
  gets: readonly Gain[];
  /** Null: nothing does. */
  stops: string | null; // "Your passkey"
  /** The one order that closes it, with its words. Null when there is nothing to close. */
  close: { words: string; order: PersonOrder } | null;
}

// ---------------------------------------------------------------- keys for programs and agents

export interface Key {
  id: string;
  name: string;
  for: 'program' | 'agent';
  /** The first signs only. The key itself is shown once, when it is made. */
  starts: string;
  allows: readonly string[];
  /** Empty: from anywhere. */
  addresses: readonly string[];
  /** Every request carries a signature. Always so for a key that can trade. */
  signs: boolean;
  made: Time;
  ends: Time | null;
  used: Time | null;
  over: { at: Time; words: string } | null;
}
export type { AssistantInvite, AssistantJob, AssistantProposal } from '@intafaced/contracts/identity-assistant-procedures';

export interface AssistantInbox {
  owner: string;
  now: Live<{ enabled: boolean; invite?: AssistantInvite | undefined; canStart?: boolean | undefined; jobs: AssistantJob[] }>;
  decide(input: AssistantDecision): Promise<AssistantReply>;
}
export interface Keys {
  assistant?: AssistantInbox;
  list: readonly Key[];
  /** Null: we haven't set one, and then none can be made. */
  most: number | null;
}
/** The link they send to a friend. Who came by it is the friend's to tell, so only how many is known. */
export interface Inviting {
  /** Null: they have none yet. */ link: string | null;
  joined: number;
}
/** What may place orders for this person without asking them each time, because their wallet allowed it. None of it can take money out. */
export interface Trader {
  /** `app`: this device, for the orders they press. `stops`: the exits INTAFACED sets for them. Any other: another device of theirs, or a `program`. */
  id: string;
  /** Another program than ours, by the name it has at the exchange. Absent: a device of theirs, or the stops. */
  program?: string;
  /** Of another device: the `id` it has among `devices`, also after it was signed out. */
  device: string | null;
  /** Of another device: false once it is signed out, and then no order of it is taken. Null: nobody could say. */
  signedIn: boolean | null;
  /** Null: it doesn't end by itself. */
  ends: Time | null;
  /** False: allowed, but the key it needs is not in this browser any more. */
  here: boolean;
  /** How many exits stand on it. Null: nobody could say. */
  uses: number | null;
}
export interface KeyUse {
  at: Time;
  words: string; // "POST /orders"
  ok: boolean;
  /** Came from an address that isn't on its list. */
  stranger: boolean;
  /** How long the answer took, in milliseconds. Absent: not measured. */
  took?: number;
}

// ---------------------------------------------------------------- being told, and settings

/** The `code` of an answer that waits for the digits in the message we sent to this device. */
export const PUSH_NEEDS_CODE = 'push_needs_code';
export type Way = 'app' | 'email' | 'push' | 'sms' | 'telegram';
/** How we may reach this person. What we told them is `plug.daily.inbox`, and `daily.alerts.ways` is the part of this that price alerts use. */
export interface Telling {
  /**
   * `off`: we can't send this way now, and `words` says so.
   * For `push`: `here` is true only when this browser holds the active subscription; `step` is the one next step when this browser
   * cannot allow alerts yet (for example iPhone Safari before Add to Home Screen); `note` is a device caveat (for example Brave restart).
   * For `telegram`: a `step` says that their chat is linked and no longer takes our messages.
   */
  ways: readonly {
    way: Way;
    state: 'on' | 'not set up' | 'asked' | 'off';
    to: string | null;
    words: string;
    here?: boolean;
    /** So many other devices of theirs hear us too. */
    others?: number;
    devices?: readonly string[];
    step?: string;
    note?: string;
  }[];
  /** `always`: security. It can't be switched off. */
  about: readonly { id: string; words: string; on: readonly Way[]; can: readonly Way[]; always: boolean }[];
}
export interface Settings {
  language: string;
  languages: readonly { code: string; name: string }[];
  /** Totals are shown in this. Prices stay in their own. */
  currency: string;
  currencies: readonly string[];
  hideAmounts: boolean;
  /** Up and down in colours that everyone can tell apart. */
  clearColours: boolean;
  sounds: boolean;
  /** Trading keys on the desk. */
  keys: boolean;
  /** How large the text is, everywhere. */
  size: 'small' | 'normal' | 'large';
  /** Nothing moves by itself, whatever the machine says. */
  calm: boolean;
}

// ---------------------------------------------------------------- orders

export type PersonOrder =
  // the first minutes
  /** `second`: beside the one they have, which stays as it is. Only while `wallets` offers it. */
  | { do: 'make a wallet'; second?: true }
  /** From now on they trade from this one of `wallets.here`. It asks for a yes in that wallet; without one, the wallet before it stays. */
  | { do: 'connect a wallet'; id: string }
  /** `key` comes back once, as a `Secret`. */
  | { do: 'back up the wallet'; with: 'key' | 'second passkey' | 'mail' | 'no mail' }
  /** For whoever lost the device that opens it. `ask` begins the wait and tells everyone on the account, and any device of theirs can `stop` it. */
  | { do: 'get back into the wallet'; step: 'ask' | 'stop' | 'send the code' | 'make the passkey' }
  | { do: 'get back into the wallet'; step: 'use the code'; code: string }
  /** Says who brought this person. Once, and only for a while after joining. */
  | { do: 'accept the invite' }
  // who I am
  | { do: 'change name'; name: string }
  | { do: 'change handle'; handle: string }
  | { do: 'be findable'; on: boolean }
  | { do: 'prove email' }
  | { do: 'change email'; to: string }
  | { do: 'change phone'; to: string | null }
  // getting in, and proving it
  | { do: 'change password'; now: string; next: string }
  /** After "somebody got in": only a password proved with a code by mail opens the account again, so that the old one is of no use to a thief. */
  | { do: 'renew password'; next: string }
  | { do: 'add passkey'; label: string }
  | { do: 'rename passkey'; id: string; label: string }
  /** Every sign-in asks for the passkey too: the step that makes it a lock. */
  | { do: 'ask for my passkey'; on: boolean }
  | { do: 'add authenticator' }
  | { do: 'replace authenticator' }
  | { do: 'new recovery codes' }
  | { do: 'link wallet' }
  /** Any way in, also the authenticator. */
  | { do: 'remove way in'; id: string }
  | { do: 'set mail word'; word: string }
  | { do: 'set idle sign-out'; seconds: number | null }
  | { do: 'lock changes' }
  | { do: 'ask to unlock' }
  | { do: 'stop the reset' }
  // devices
  | { do: 'sign out' }
  /** At once, without a proof. A trusted device may still come back with only a password or a code. */
  | { do: 'sign out device'; id: string }
  /** Signs it out and trusts it no more: the one for "that wasn't me". */
  | { do: 'forget device'; id: string }
  | { do: 'sign out the others' }
  | { do: 'that was me'; id: string }
  | { do: 'let in'; id: string }
  // emergencies and leaving
  | { do: 'freeze'; why: 'someone got in' | 'a break' | 'my own reasons' }
  /** Starts the wait and tells everyone on the account. */
  | { do: 'ask to unfreeze' }
  | { do: 'unfreeze' }
  /** The big one: signs out every device, this one too, ends every key, freezes, and opens the list in `standing.brokenInto`. */
  | { do: 'someone got in' }
  | { do: 'looked over'; what: 'devices' | 'addresses' }
  | { do: 'tell of stolen money'; words: string }
  | { do: 'appeal'; words: string }
  | { do: 'close account' }
  | { do: 'keep account' }
  /** Everybody has one: a second press gives the same link. */
  | { do: 'make my link' }
  // keys
  /** One that only reads, for a program of theirs. It is shown once, and ends by itself. */
  | { do: 'make key'; name: string }
  | { do: 'end key'; id: string; why?: string }
  | { do: 'end all keys' }
  | { do: 'stop trading for me'; id: Trader['id'] }
  // being told, and settings
  /** Push: `this-device` and null are this one, `others-off` ends every other one, and six digits confirm this one. Telegram: `chat` asks for the address that links it, null ends it. */
  | { do: 'tell me by'; way: Exclude<Way, 'app'>; to: string | null }
  | { do: 'tell me about'; id: string; way: Way; on: boolean }
  | {
      do: 'set';
      settings: Partial<Pick<Settings, 'language' | 'currency' | 'hideAmounts' | 'clearColours' | 'sounds' | 'keys' | 'size' | 'calm'>>;
    };

/** A file for the person, to be saved on their device. */
export interface DataFile {
  name: string;
  type: string;
  text: string;
}

/** What closing the account would meet right now: at the exchange, in our own books, and in what still runs for them. */
export interface Closing {
  /** What has to end first, in words. `to`: the room it is settled in. Empty: it can be closed. */
  inTheWay: readonly { id: string; words: string; first: string; to: 'home' | 'money' | 'wallet' | null }[];
  /** What is theirs in their accounts, by coin and to the last digit. It stays theirs. */
  money: readonly { asset: string; amount: Dec }[];
  /** How many days it stays open after they asked. Null: our service doesn't say. */
  waitDays: number | null;
  /** The last time it was due it stayed open, because of this. */ stopped: { at: Time; why: readonly string[] } | null;
}

/** What a freeze leaves at the exchange: it ends the stops we set and takes back only what we send by ourselves. */
export interface LeftStanding {
  /** Stops it ended, as long as what they protected is still held and nothing else protects it. */
  stops: readonly { id: string; coin: string; holds: 'long' | 'short' | 'coin'; size: Dec; price: Dec }[];
  /** Orders that can still open something. `stopCannotFollow`: we were to set its stop once it fills, and can't now. */
  orders: readonly { id: string; coin: string; side: 'buy' | 'sell'; size: Dec; price: Dec; stopCannotFollow: boolean }[];
  /** Stops on a coin that go on: each was set more than a day before, and only sells that coin into dollars on the same account. */
  keeps: readonly { id: string; market: MarketId; coin: string; size: Dec; price: Dec }[];
  /** An account of theirs couldn't be read, so there may be more. */
  unread: boolean;
}

// ---------------------------------------------------------------- the part of the plug

export interface Person {
  /** For everybody, also a visitor. The rest is `unknown` until somebody is signed in. */
  door: Live<Door>;
  /** What was typed is checked by the service, never only by the screen. */
  enter(order: DoorOrder): Promise<Answer>;
  /** How long somebody waits who has lost the authenticator and its codes, "3 days". Null: our service has set none, so it can't be done. */
  removal: Live<string | null>;

  first: Live<First>;
  wallets: Live<Wallets>;
  /** The card with the wallets is asked for: by a room, or by the engine where only the person can say which one. It stands above every room. */
  picking: Live<boolean> & { set(on: boolean): void };
  me: Live<Me>;
  standing: Live<Standing>;
  security: Live<Security>;
  devices: Live<Devices>;
  /** What each thing of theirs would open for a stranger, the worst first. */
  reach: Live<readonly Reach[]>;
  happened: Live<readonly Happened[]>;
  keys: Live<Keys>;
  inviting: Live<Inviting>;
  keyUse(id: string): Live<readonly KeyUse[]>;
  traders: Live<readonly Trader[]>;
  telling: Live<Telling>;
  /** What they write to Support, and what comes back. */ letters: Letters;
  /** A visitor has settings too, on this machine only. */
  settings: Live<Settings>;
  /** What still stands in the way of closing the account, and what stays the person's own. Asked fresh each time; `no`: why nobody can say. */
  closing(): Promise<Closing | { no: string }>;
  /**
   * What we keep about their account, as one file: how they get in, their devices, what happened, their letters and price alerts. No password, key or code is
   * in it. Trades and money have a file of their own (`money.file`).
   */
  data(): Promise<DataFile | Refused>;
  /** What their freeze left at the exchange. Asked fresh each time, and it fails where nobody can say. */
  leftStanding(): Promise<LeftStanding>;

  before(order: PersonOrder): Before;
  do(order: PersonOrder): Promise<Answer>;
  /** Answers an `Ask`. A wrong code is `refused` and the ask stays open; after too many it is over. */
  prove(ask: Ask, proof: { with: Proof; code?: string; also?: string }): Promise<Answer>;
  /** "Send it again", for an ask that sent a code. */
  again(ask: Ask): Promise<Answer>;
  /** The person gave up: nothing is sent, and what was prepared is thrown away. */
  over(ask: Ask): void;
}

/** What an engine really has of it. What `can` refuses isn't offered anywhere: no room and no command shows a press that does nothing. */
export type PersonHere = Pick<
  Person,
  'me' | 'standing' | 'security' | 'devices' | 'reach' | 'happened' | 'before' | 'do' | 'prove' | 'again' | 'over'
> &
  Partial<Omit<Person, 'settings'>> & {
    /** Only the settings that change something here. */ settings?: Live<Partial<Settings>>;
    /** Whether the actions file has loaded (omitted when actions are always ready). */ ready?: Live<boolean>;
    can(what: PersonOrder['do']): boolean;
  };
