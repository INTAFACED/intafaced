import type { Amount } from '@intafaced/ledger-client/money';

/**
 * A public account of the real exchange as play money. It is read and shown, and then takes the place of the person's play-money account:
 * by itself when they have never traded on that, else only on their yes. It is a copy of one moment: from then on it is the person's own,
 * and nothing of it ever goes back. Only a practice exchange has this.
 */
export type AccountReadFailure =
  /** What was typed is not an address, or that borrowed book is gone. */
  | 'not_an_address'
  /** The exchange says that nothing was ever there, or that nothing is left. A reading that failed never says this. */
  | 'nothing_there'
  /** All it has is in vaults or in staking, or in coins that are not here. */
  | 'nothing_to_copy'
  /** The real exchange didn't answer, or not in time. */
  | 'no_answer'
  /** It answered with something that is not understood here. */
  | 'unreadable'
  /** So many people are waiting that nobody else is taken into the line now. */
  | 'too_many_waiting';

export type AccountCopyRefusal =
  /** The person has traded here, or moved money. What they did goes only when they say so. */
  | 'has_traded'
  /** Money is leaving the account or arriving on it right now. */
  | 'money_on_its_way'
  /** Something borrowed on the account isn't paid back. */
  | 'still_owed'
  /** The reading is too old or gone. It has to be read again. */
  | 'read_again';

export type AccountCopyLeftWhy =
  /** This market, or this coin, is not here. */
  | 'not_here'
  /** An order the exchange works off piece by piece. */
  | 'in_slices'
  /** A kind of order that is not known here. */
  | 'unknown_kind'
  /** It only closes, and there is no position for it to close. */
  | 'closes_nothing'
  /** The coin it would sell is not in the copy, or not enough of it. */
  | 'coin_missing'
  /** An account holds so many orders at most. The ones farthest from the price stay behind. */
  | 'too_many';

/** What the account has there and the copy doesn't. Nothing is ever dropped without standing here. */
export interface AccountCopyLeft {
  readonly what: 'position' | 'order' | 'coin';
  /** The exchange's own name. */
  readonly name: string;
  readonly side: 'long' | 'short' | 'buy' | 'sell' | null;
  readonly size: Amount;
  /** Dollars, of a coin or of what a position holds, whose result so far is in the copied dollars. Null: the exchange has no price. */
  readonly worth: Amount | null;
  readonly why: AccountCopyLeftWhy;
}

/** A coin that became dollars at the exchange's price: another dollar, or one that a loan stood on. Below zero: it was owed. */
export interface AccountCopyTurned {
  readonly coin: string;
  readonly amount: Amount;
  readonly dollars: Amount;
  readonly why: 'other_dollar' | 'loan';
}

export interface AccountCopyPosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entry: Amount;
  readonly leverage: number;
  readonly isolated: boolean;
  readonly margin: Amount;
  readonly value: Amount;
  readonly result: Amount;
  /** Where it would be closed by force, as the exchange says, or by the rules here where it doesn't say. Null: at no price. */
  readonly liquidation: Amount | null;
}

export interface AccountCopyOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  /** The price it wakes up at. Null: it stands in the book already. */
  readonly trigger: Amount | null;
  /** Its limit, or the worst price it takes when it trades at the market (`limit` false). */
  readonly price: Amount;
  readonly limit: boolean;
  readonly size: Amount;
  readonly closesOnly: boolean;
  readonly placedAt: Date;
  /** The `id` of the entry it waits behind. */
  readonly behind: string | null;
}

export interface AccountCopyCoin {
  readonly coin: string;
  readonly size: Amount;
  readonly worth: Amount;
}

interface AccountCopySource {
  /** Null: a borrowed book, and whose it is, nobody is told. Or the person had it forgotten. */
  readonly address: string | null;
  /** The moment it was read, by the exchange's own clock. */
  readonly at: Date;
  /** False: the account was trading while it was read, so an order or a trade of that second may be missing. */
  readonly steady: boolean;
  /** The exchange named only a part of the orders that wait there, so any of the others may be a stop. How many there are, nobody knows. Absent: it named all. */
  readonly ordersCut?: true;
  /** What the account is worth there and what the copy is worth here, at the same prices. The rest is in `left`. */
  readonly there: Amount;
  readonly here: Amount;
  /** About what the address holds beside that account, in vaults and in staking. None of it is copied. Null: not known, or not yet. */
  readonly elsewhere: Amount | null;
  readonly left: readonly AccountCopyLeft[];
  /** How many are left out in all: `left` names at most a hundred, those worth most first. */
  readonly leftInAll: number;
  readonly turned: readonly AccountCopyTurned[];
}

/** What the exchange counted for the account at an earlier moment. */
export interface AccountWorthThen {
  readonly at: Date;
  readonly worth: Amount;
}

/** Everything the copy would hold, before anything is saved. */
export interface AccountFound extends AccountCopySource {
  /**
   * What it was worth from its first day until it was read, the oldest first, including vaults, staking and transfers.
   * A borrowed book can show this line while being read. Null when unknown or still on its way.
   */
  readonly history: readonly AccountWorthThen[] | null;
  /** Without the open results. */
  readonly dollars: Amount;
  readonly positions: readonly AccountCopyPosition[];
  readonly orders: readonly AccountCopyOrder[];
  readonly coins: readonly AccountCopyCoin[];
}

/** How the names of trades and funding begin that came with a copy. Nobody traded them here. */
export const COPIED = 'copied:';

/** What happened on the account before it was copied. It stands beside what happens here. The last days come with the copy, the oldest follow. */
export interface AccountCopyPast {
  /** `missing`: the exchange didn't tell it, asked again and again. */
  readonly state: 'coming' | 'here' | 'missing';
  readonly trades: number;
  /** From here on no trade is missing. Null: there never was an older one. Both times only say something when it is `here`. */
  readonly tradesFrom: Date | null;
  readonly fundingFrom: Date | null;
  /** Funding from before `fundingFrom` is still being read. Everything else is here. */
  readonly older: boolean;
  /** Trades that are not told: in a coin that nobody can own here, or paid in another dollar. */
  readonly left: number;
}

/** The copy that was made. What it holds now, the account itself says. */
export interface AccountCopyMade extends AccountCopySource {
  /** The reading it was made of. One reading never makes a second copy. */
  readonly reading: string;
  readonly copiedAt: Date;
  /** What its open positions had made by then, before the person had them: no result of theirs. Absent: it wasn't kept, or a price was missing. */
  readonly openResult?: Amount;
  readonly positions: number;
  readonly orders: number;
  readonly coins: number;
  /** Null: a borrowed book, and what its owner did before is nobody's past here. Or the address was forgotten before this was read. */
  readonly past: AccountCopyPast | null;
}

export interface AccountReading {
  /** Names this reading when it is copied. */
  readonly id: string;
  /** Which of the lent ones it is, by the number it was offered under. Whose it is stands nowhere. Null: an address was pasted. */
  readonly book: string | null;
  readonly state: 'waiting' | 'reading' | 'failed' | 'done';
  /** How many people are read first. */
  readonly ahead: number;
  readonly failure: AccountReadFailure | null;
  /** What was pasted is a key that only trades for an account. That account was read. */
  readonly byKey: boolean;
  /** Other accounts of the same person on the exchange, with money and trades of their own that are not in this one. */
  readonly others: readonly { readonly name: string; readonly address: string }[];
  /** From `done` on. While nothing refuses it and `copy` isn't made of it, it is being copied. */
  readonly found: AccountFound | null;
}

/** A trade in futures that is over. */
export interface AccountClosedTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  /** What it made after its fees, in dollars. What holding it cost or brought is not in it. */
  readonly result: Amount;
  /** When its last fill was. Of an account that is lent only the day, at 00:00 UTC. */
  readonly filledAt: Date;
  /** How it went. Never of an account that is lent: every figure in it would help to find out whose it is. */
  readonly trade?: AccountTradeBefore;
}

/** How a trade that is over went, from its own fills. Every amount in dollars is exact. The two prices are averages, rounded half up. */
export interface AccountTradeBefore {
  readonly openAt: Date;
  /** All that was opened, and closed again. */
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly closePrice: Amount;
  /** Before fees. `result` is this less the fees. */
  readonly pricePnl: Amount;
  readonly feesTotal: Amount;
  readonly fills: number;
  /** What holding it brought, or cost when it is below zero. Absent: it isn't known to the last hour, so nobody is told a sum. */
  readonly fundingTotal?: Amount;
}

/**
 * What an account that somebody only looks at did before it was read, the newest first. The public list of trades names both sides of each, so one
 * exact fill says whose an account is: of one that is lent there are only closed trades, with their day.
 */
export interface AccountBefore {
  /**
   * `coming`: nothing is known yet while the lists are empty. Once trades stand in them no more will come, and only what holding the newest one cost is
   * still being read. `missing`: the exchange didn't tell it. `too_often`: too many ask right now. Both can be asked again a minute later.
   */
  readonly state: 'coming' | 'here' | 'missing' | 'too_often';
  readonly lent: boolean;
  /** From here on no trade is missing. Null: there never was an older one, or the lists are empty and `state` isn't `here`. Of a lent account a day begins there. */
  readonly tradesFrom: Date | null;
  readonly closed: readonly AccountClosedTrade[];
  /** Empty for a lent account. */
  readonly fills: readonly AccountFillBefore[];
}

export interface AccountFillBefore {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  /** In dollars. Null: it was paid in something else. */
  readonly fee: Amount | null;
  /** What it made without fees. Null: it closed nothing. */
  readonly realisedPnl: Amount | null;
  readonly filledAt: Date;
}

export interface UserVenueAccountCopy {
  /** The last address the person asked for, and what stands there. It is kept for a quarter of an hour, and never written down. */
  readonly reading: AccountReading | null;
  /** The play-money account that stands here now. */
  readonly stands: string;
  /** The person has traded on it since it opened, or moved money. */
  readonly traded: boolean;
  /** What the account that stands here now is a copy of. */
  readonly copy: AccountCopyMade | null;
  /**
   * The deposits that another account of this person here received, by the names `arrivals` gives them: one that a copy took the place of, or a copy
   * that is gone. The account that stands here lists none of them, and they arrived all the same.
   */
  readonly paidElsewhere?: readonly string[];
  /** Public time and worth only, for the active borrowed copy after its reading expires. */
  readonly chart?: readonly AccountWorthThen[];
  /** Why the reading isn't copied, or the copy that was asked for not made or not taken back. */
  readonly refused: AccountCopyRefusal | null;
}

/** A real book from the public chain, for whoever has no address of their own at hand. */
export interface BorrowedBook {
  readonly id: string;
  readonly worth: Amount;
  readonly trades: number;
  /** The largest first. */
  readonly markets: readonly string[];
  /** How many of them have no stop. */
  readonly noStop: number;
}

export type AccountCopyFrom = { readonly address: string } | { readonly book: string };

export interface AccountCopyWanted {
  readonly reading: string;
  /** The account (`stands`) the person said may be set aside although they have traded on it. */
  readonly over: string | null;
}

export interface AccountCopyUndo {
  /** The copy (`stands`) that is taken back. When another account stands there by now, nothing happens. */
  readonly stands: string;
  /** The person said that what they did on it since goes too. */
  readonly evenTraded: boolean;
}

export interface AccountCopyForget {
  /** The copy (`stands`) whose address is forgotten. When another account stands there by now, nothing happens. */
  readonly stands: string;
}

/** What somebody asks about the trades of a public address. `address` null: how far the last one is. `seen`: the version they have already. */
export interface AccountTradesAsk {
  readonly address: string | null;
  readonly seen: number | null;
}
export type AccountTradesFailure =
  | 'not_an_address'
  /** The exchange itself says that nothing was ever traded from there. */
  | 'no_trades'
  | 'no_answer'
  | 'unreadable'
  | 'too_many_waiting';

/** One trade in futures from flat to flat. */
export type AccountWholeTrade = AccountClosedTrade & {
  readonly trade: AccountTradeBefore;
  /** The exchange closed it by force with its last fill. */
  readonly liquidated: boolean;
  /**
   * What holding it cost or brought, as far as it is surely its own. `whole` false: on some of its days another trade stood in the same market, and the
   * exchange tells one figure for both. That one is in `fundingApart`. Absent: not known, or not yet.
   */
  readonly held?: { readonly heldPaid: Amount; readonly whole: boolean };
};

/** Every finished trade in futures that the exchange still tells of a public address, to look at only. Nothing of it is ever anybody's account here. */
export interface AccountTrades {
  /** The address the trades are of. Another one than was typed when that was a key that only trades (`byKey`). */
  readonly address: string;
  readonly byKey: boolean;
  /** Other accounts of the same person there. Their trades are not in these. Only looked for where this one has none. */
  readonly others: readonly { readonly name: string; readonly address: string }[];
  /** `reading`: nothing is known yet. `here`: what stands in it is right, and `coming` says what is still added. */
  readonly state: 'reading' | 'here' | 'failed';
  readonly failure: AccountTradesFailure | null;
  /** Grows with every change, so nobody is sent the same list twice. */
  readonly version: number;
  /** What is still being read. Null: nothing. */
  readonly coming: 'older' | 'funding' | null;
  /** The oldest fill that is read. No fill since then is missing. */
  readonly tradesFrom: Date | null;
  /** The exchange lists older ones, and they couldn't be read. */
  readonly olderUnread: boolean;
  /** The newest first. Null: they are those of the version that was seen. */
  readonly trades: readonly AccountWholeTrade[] | null;
  /** Ended trades that began before `tradesFrom`, or paid a fee in something else than dollars. They are in no trade above. */
  readonly cut: number;
  readonly open: number;
  /** What the fills in futures made after their dollar fees and that is in none of the trades above. Together they are all of them, to the last digit. */
  readonly apartResult: Amount;
  /** What holding cost since the first of these trades and that is in none of them. Null: not known, or not yet. */
  readonly fundingApart: Amount | null;
  /** Coins that were bought or sold themselves. They are no trade here. */
  readonly coinFills: number;
}
