/**
 * ORDERS FROM YOUR OWN WALLET: buying or selling a coin while the money stays in the person's wallet until it trades. `plug.fromWallet`, one optional
 * field, and one choice where somebody already buys or sells a coin. It isn't a room of its own.
 *
 * What moves money goes the way of every other move: seen once (`review`), confirmed once (`send`). An order may need a permission first, and a weekly
 * buy or a stop is one: those are transactions the wallet sends itself, each for a network fee. What went out is kept before it goes, so a lost answer
 * is asked for and nothing goes out twice, also after a reload.
 */
import type { Dec, Live, Refused, Time } from '../plug.ts';

export type Every = 'day' | 'week' | 'month';
export type WalletWay = 'now' | 'at price' | 'repeat' | 'stop';
/** `coin`: as the app calls it ("ETH"). `give`: dollars to buy with, or coins to sell. `opened`: when its form was opened, so one form is one order. */
export type WalletAsk =
  | { do: 'now'; side: 'buy' | 'sell'; coin: string; give: Dec; opened: Time }
  /** Waits for that price or better, in dollars for one. */
  | { do: 'at price'; side: 'buy' | 'sell'; coin: string; give: Dec; price: Dec; days: number; opened: Time }
  /** Buys for so many dollars each time. */
  | { do: 'repeat'; side: 'buy'; coin: string; give: Dec; every: Every; times: number; opened: Time }
  /** Sells all of `give` once the price has fallen to `price`, or nothing. */
  | { do: 'stop'; side: 'sell'; coin: string; give: Dec; price: Dec; days: number; opened: Time };

export interface Sum {
  asset: string;
  amount: Dec;
}
/** Money that lies apart and can come back to the wallet. */
export interface Put extends Sum {
  /** The orders that end for good in the same transaction, by their `id`. Left out: none does. */
  ends?: readonly string[];
}
export interface WalletProblem {
  field: 'amount' | 'price' | 'times' | 'account';
  words: string;
  weight: 'stops' | 'warns';
}
/** What the wallet may be asked for, and until when: a permission is not a payment. */
export interface Permit {
  asset: string;
  /** The most that can ever be taken with it, and only for an order the person confirmed. */
  most: Dec;
  /** What the running orders still need of it. Null: nobody can say right now. */
  needed: Dec | null;
  /** `orders`: for what is bought or sold once. `plans`: for weekly buys and stops. */
  for: 'orders' | 'plans';
  /** What is more than they need may be for another app. `cut`: the figure they need, down to which the person can set it by `cut`. */
  others?: { cut: Dec | null };
  /** In a review: so much of it is allowed before this order, and a part of that may be for another app. */
  before?: Dec;
}

declare const sealedWallet: unique symbol;
export interface WalletReviewed {
  readonly [sealedWallet]: true;
  /** The order's own number. */
  readonly id: string;
  readonly ask: WalletAsk;
  /** All that leaves the wallet, together. */
  readonly gives: Sum;
  /** What they get at least, together, after every fee that is taken out of the trade. Below it nothing trades. */
  readonly least: Sum;
  /** What is likely now. Only for `now`. */
  readonly about: Sum | null;
  /** For one coin at the least. Null: a repeated one trades at the market price of each time, and its floor is no price that anybody pays. */
  readonly price: Dec | null;
  /** Our fee as a share, "0.0002". It is taken out already. */
  readonly fee: Dec;
  /** The network's own part, in what is bought, taken out already. Null: it is known once it trades. */
  readonly network: Dec | null;
  /** So many transactions the wallet sends itself first, and what the network takes for all of them. Null: it couldn't be asked. */
  readonly transactions: number;
  readonly takes: Sum | null;
  /** What there is to pay the network with. Null: it couldn't be read. */
  readonly fuel: Sum | null;
  /** The last moment at which any of it can trade. */
  readonly ends: Time;
  /** The permissions it gives or raises. Empty: what is needed is there already. */
  readonly permits: readonly Permit[];
  /** For a repeated one: how much each time, and when. */
  readonly each: {
    gives: Dec;
    /** How far below the market price of that moment, as a share. This is what protects each of them. */
    within: Dec;
    /** The last defence, should that price itself be wrong. Far below what it brings on an ordinary day, so it is never said as what they get. */
    least: Dec;
    times: readonly Time[];
  } | null;
  /** How often the wallet asks. */
  readonly asks: number;
  /** Why it can't be confirmed as things stand, such as nothing to pay the network with. */
  readonly stop: string | null;
  /** The same order from before that has no answer yet, or a repeated one or a stop just like it that goes on. It comes first: going on takes `'order anyway'`. */
  readonly open: readonly WalletOrder[];
  readonly until: Time;
}
export type WalletOutcome =
  /** `item`: go on there, it says where the order is. */
  | { result: 'accepted'; item: string }
  | { result: 'refused'; code: string; words: string; /** Something went out before that and is kept there. */ item?: string }
  /** Nobody knows yet, and `item` says so until somebody does. Null: the press broke off, so there is no page that could say it. */
  | { result: 'unanswered'; item: string | null; words: string };

export type WalletState =
  /** The permission or the order itself is on its way into the network. */
  | 'getting ready'
  /** A press went no further: what is there is safe, and it can go on. */
  | 'half way'
  | 'waits'
  /** It repeats, and the next one has its time. */
  | 'runs'
  /** `final` says whether the network can still take that back. */
  | 'traded'
  | 'stopping'
  | 'stopped'
  /** Its time is over and it didn't trade. For a repeated one: all of its times are over. */
  | 'ended'
  | 'refused'
  /** Nobody can say right now, so nothing is concluded. */
  | 'unsure'
  /** It was confirmed and nobody has it so far. Until `ends` the first try can still come in. */
  | 'not there';
/**
 * `go on`: the same order again, with the signature it has; never a new one. `drop`: puts away what never became an order. `rule out`: a transaction
 * that makes it impossible for good, where a stop alone leaves it possible.
 */
export type WalletAct = 'stop' | 'go on' | 'drop' | 'rule out';
/**
 * What keeps one that waits from trading, so that nobody counts on it. `money`: the wallet holds less than the next trade takes. `permission`: it allows
 * less than that. `other`: `words` says it.
 */
export type Stuck = { is: 'money' | 'permission'; has: Dec; needs: Dec } | { is: 'other' };
export interface WalletOrder {
  id: string;
  do: WalletWay;
  /** The number it had until it was gone on with afresh. Whoever still has that one open sees this one. */
  was?: string;
  side: 'buy' | 'sell';
  coin: string;
  /** All of it, together. */
  gives: Sum;
  /** Null: for a repeated one, where nothing worth knowing is promised for all of them. */
  least: Sum | null;
  /** The price it waits for, in dollars for one. Null: it waits for none. */
  price: Dec | null;
  at: Time | null;
  ends: Time;
  state: WalletState;
  final: boolean;
  /** Why it stands like that, in a sentence. */
  words: string | null;
  stuck?: Stuck;
  /** Nobody has said yet that they took it. An answer can have been lost, so it may be out all the same. */
  unsent?: true;
  /**
   * The wallet allows less than what waits there can still take, so not all of it can trade. `to`: what it would allow after `raise`, for everything of
   * theirs that sells the same coin in the same way, together.
   */
  raise?: { now: Dec; to: Dec };
  /** It is `stopping`, and nobody stopped it: it was turned down after it was signed, and whoever has it could still trade it. */
  turnedDown?: true;
  /** What came in for it so far. */
  got: Sum | null;
  /** For a repeated one: every time that is known, in order. `next`: the next one. */
  each?: readonly { at: Time; state: 'comes' | 'open' | 'traded' | 'missed' | 'stopped'; got: Dec | null }[];
  times?: { done: number; all: number; next: Time | null; gives: Dec };
  may: readonly WalletAct[];
  /** What stopping it takes: a signature costs nothing, a transaction a network fee. */
  stopping: 'signature' | 'transaction';
  proof: string | null;
}
/** One trade that an order from the wallet made. Every cost is in it already: `gives` left, and `got` came in for it. */
export interface WalletTrade {
  /** The number of the order, or of that part of a repeated one. */
  id: string;
  /** Null: it is still being looked up. */
  at: Time | null;
  side: 'buy' | 'sell';
  coin: string;
  gives: Sum;
  got: Sum;
  transaction: string;
  /** The network's own page of it. */
  proof: string | null;
}
export interface WalletTrades {
  /** The newest first. */
  list: readonly WalletTrade[];
  /** There are older ones that aren't here. */
  more: boolean;
  /** What we put into the wallet there, and when: its money isn't real. Null: that can't be read now. Left out: nobody keeps what came into it. */
  given?: readonly (Sum & { at: Time })[] | null;
}
export interface WalletNow {
  /** The coins it can trade, against dollars. */
  coins: readonly string[];
  /** Where it trades and `have` was counted, by the network's name: a wallet holds other amounts on another one. Null: nobody here can name it. */
  network?: string | null;
  /** The same network, by its number. */
  chainId?: number;
  /** The network's own coin there, which pays for its transactions and is none of `have`. Left out: it wasn't read. */
  fuel?: Dec;
  /** `unproven`: the wallet has to say once that it is theirs. That signature is free and moves nothing. */
  wallet: 'none' | 'unproven' | 'ready';
  /** What the wallet holds of dollars and of each coin. A coin that is missing here wasn't read. */
  have: Readonly<Record<string, Dec>>;
  /** What it holds is still being read for the first time, so nothing is in `have` yet. */
  reading?: true;
  /** What a wallet calls a coin, where that isn't the app's name: ETH that can be traded there is WETH, and the ETH that pays the network isn't in `have`. */
  calls?: Readonly<Record<string, string>>;
  /** Why nothing can be ordered now. Null: it can. */
  off: string | null;
  /** What the running orders still need of each, together. A coin that is missing here wasn't read. */
  needed?: Readonly<Record<string, Dec>>;
  /** What there is to know about this wallet and belongs to no single order. */
  notes?: readonly string[];
  /** It was away and still reads what happened since. */
  late: string | null;
  repeats: boolean;
  most: { days: number; times: number };
  fee: Dec;
  /** Its money isn't real, and this much of it can be put into the wallet. Null: there is none to get. */
  gift: readonly Sum[] | null;
}
export interface FromWallet {
  /** Whether its service runs. Until it does a screen looks complete without it. */
  here: Live<boolean>;
  /** Whether the open wallet can send a transaction itself. False: a permission, a repeated buy or a stop would be turned away. Left out: it can. */
  sends?: Live<boolean>;
  now: Live<WalletNow>;
  /** The ones that wait first, then the newest. */
  items: Live<readonly WalletOrder[]>;
  /** What the wallet has allowed. Only what is above zero. */
  permits: Live<readonly Permit[]>;
  /** What lies in the order account of a repeated buy or a stop that is over, and can come back to the wallet. */
  aside: Live<readonly Put[]>;
  /** Everything that traded, for Activity. `items` has a long order as one, and its latest parts. Optional: not everybody who draws a wallet has it. */
  trades?: Live<WalletTrades>;
  /** One signature that says the wallet is theirs. */
  prove(): Promise<{ ok: true } | Refused>;
  gift(): Promise<{ ok: true } | Refused>;
  look(ask: WalletAsk): readonly WalletProblem[];
  /** What is likely now for `now`: a real price from whoever would trade it. */
  quote(ask: WalletAsk): Promise<{ about: Dec; least: Dec } | Refused>;
  review(ask: WalletAsk): Promise<WalletReviewed | Refused>;
  /** `step`: what the wallet is asked right now, in a sentence. */
  send(reviewed: WalletReviewed, agreed: readonly string[], step?: (words: string) => void): Promise<WalletOutcome>;
  act(item: string, what: WalletAct): Promise<{ ok: true; words?: string } | Refused>;
  /** Takes every permission away that isn't needed, or all of them: then nothing that waits can trade. Neither ever allows more than before. */
  allow(to: 'needed' | 'nothing'): Promise<{ ok: true } | Refused>;
  /** Allows again what an order needs, up to the figure that its `raise` said and they read. */
  raise(item: string, to: Dec): Promise<{ ok: true } | Refused>;
  /** Allows no more than the orders here need, where the rest may be for another app: the figure that the permission named and they read. */
  cut(permit: Pick<Permit, 'asset' | 'for'>, to: Dec): Promise<{ ok: true } | Refused>;
  /** `ends`: every order that they read ends for good with it. Where another one would, nothing goes out. */
  bringBack(ends: readonly string[]): Promise<{ ok: true } | Refused>;
  /** Every step that ends all of it and brings the money home without us, as a file to keep. */
  wayHome(): Promise<{ name: string; type: string; text: string } | Refused>;
  /** Ends whatever still buys by itself from the open wallet, in one transaction. `elsewhere`: also what other apps ordered there. Stops of ours stay. */
  endAll(elsewhere: boolean): Promise<{ ok: true } | Refused>;
}
