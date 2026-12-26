/**
 * THE COPY: a public account of the real exchange as play money. The plug's part for it: `plug.copy`, one optional field. Absent where
 * nothing can be copied.
 *
 * One press does it: `read` reads the account (about a second), `now` shows everything it found, and for somebody who has never traded here the
 * copy is made at once, behind what they are looking at. Only somebody who has traded here is asked first (`asks`), because their account is set
 * aside for it. `clear` takes the copy back, and what stood here before is there again. It asks in the same way once they have traded on the copy.
 *
 * It is a copy of one moment. From then on it is theirs, nothing they do reaches the real account, and nothing that happens there comes here. Our
 * server reads the address and keeps it with the copy, for this person alone: a screen with the field says so.
 */
import type { Dec, Fill, Live, MarketId, Plug, Point, Side, Time } from '../plug.ts';

/** `book`: one the app picked itself (`books`). Whose it is, nobody is told. */
export type CopyFrom = { readonly address: string } | { readonly book: string };

export interface FoundTrade {
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
  readonly entry: Dec;
  readonly leverage: Dec;
  readonly isolated: boolean;
  readonly margin: Dec;
  readonly value: Dec;
  readonly result: Dec;
  /** By the rules here. The exchange's own can differ a little for a book with several trades: call it "about". Null: at no price. */
  readonly liquidation: Dec | null;
}

export interface FoundOrder {
  readonly id: string;
  readonly market: MarketId;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  /** The price it wakes up at. Null: it stands in the book already. */
  readonly trigger: Dec | null;
  /** Its limit. Null: it trades at the market. */
  readonly price: Dec | null;
  readonly size: Dec;
  readonly closesOnly: boolean;
  readonly placed: Time;
  /** The `id` of the entry it waits behind. */
  readonly behind: string | null;
}

export interface FoundCoin {
  readonly coin: string;
  readonly size: Dec;
  readonly worth: Dec;
}

/** Something that is there and not here, or that became dollars. `words` is the whole sentence: "Your 12 PURR aren't here yet, worth $4.10." */
export interface NotTheSame {
  readonly what: 'trade' | 'order' | 'coin';
  readonly name: string;
  readonly worth: Dec | null;
  readonly words: string;
}

export interface Found {
  /** Names this reading at our service, for a question about the same account. Nothing shows it. */
  readonly reading?: string;
  /** Which of the lent ones it is (`Book.id`), so that the replay shows this account and no other. Null or absent: it is none, or nobody knows any more. */
  readonly book?: string | null;
  /** Null for a borrowed book, and once they had it forgotten. */
  readonly address: string | null;
  /** The moment it was read, by the exchange's own clock. */
  readonly at: Time;
  /** Null, or that what they pasted is a key that only trades, and this is the account it trades for. */
  readonly byKey: string | null;
  /** Their other accounts there, with money and trades of their own that aren't in this one. A press reads one: `read({ address })`. */
  readonly others: readonly { readonly name: string; readonly address: string }[];
  /** Null, or that it was trading while it was read, so something of that second may be missing. */
  readonly restless: string | null;
  /** What the account is worth there, and what the copy is worth here, at the same prices. */
  readonly there: Dec;
  readonly here: Dec;
  /** About what the address holds in vaults and staking, which is never copied. Null: not known, or not yet. */
  readonly elsewhere: Dec | null;
  /**
   * What it was worth from its first day until it was read, and what is in that. `gap` on a point: nobody knows the way there. Null: not known, or
   * not yet, or a borrowed book. `worthOf` in `live/copy/line.ts` makes of it what `Plug.worth` gives Home's own line.
   */
  readonly history: { readonly points: readonly Point[]; readonly words: string } | null;
  /** Without the open results. */
  readonly dollars: Dec;
  /** The largest first, like the coins. */
  readonly trades: readonly FoundTrade[];
  readonly orders: readonly FoundOrder[];
  readonly coins: readonly FoundCoin[];
  /** What isn't here, those worth most first. Never empty when something is missing: `leftInAll` counts those beyond the first hundred too. */
  readonly left: readonly NotTheSame[];
  readonly leftInAll: number;
  /** Coins that became dollars: other dollars, and coins that a loan stood on. */
  readonly turned: readonly NotTheSame[];
  /** One quiet line for all of it: "2 orders and 1 coin left out, 3,200 USDH counted as dollars". Null: everything is here. */
  readonly line: string | null;
}

/** `made`: the copy that stands here meanwhile, from an earlier press. "Clear" is for that one. */
export type CopyNow =
  | { readonly at: 'none' }
  /** `ahead`: how many people are read first. `again`: the exchange was silent, and it is asked once more by itself. */
  | { readonly at: 'reading'; readonly ahead: number; readonly again?: boolean; readonly made: Copied | null }
  /** Never says that an account is empty unless the exchange itself said so (`nothing there`). `words` is the whole sentence. */
  | {
      readonly at: 'failed';
      readonly why: CopyFailed;
      readonly words: string;
      readonly others: Found['others'];
      readonly made: Copied | null;
    }
  /**
   * Read, and shown before anything is saved. `asks`: they have traded here, so it needs their press. Else it is being copied now. `visiting`: read
   * before they had an account here, so nothing of it is saved anywhere. It stays while they go through the door, and then becomes their copy by
   * itself. For somebody without an account `copy()` only says that they want it: the screen opens the door.
   */
  | {
      readonly at: 'read';
      /** Local to this copy reader. Changes with the account or reading, even if the amounts and timestamp match. */
      readonly revision?: number;
      readonly found: Found;
      readonly asks: string | null;
      readonly refused: string | null;
      readonly made: Copied | null;
      readonly visiting?: true;
      /** `CopyPart.borrow`: somebody signed in only looks. It never becomes a copy, and nothing of their own can be sent until they leave it. */
      readonly looks?: Looks;
    }
  /**
   * Theirs. `found` is what came over, until the page is opened again: from then on the account itself is the answer. `asks`: they pressed
   * "Clear" and have traded on the copy, so it is still here until they say yes to this. `refused`: it can’t be taken back just now.
   */
  | {
      readonly at: 'copied';
      readonly revision?: number;
      readonly made: Copied;
      readonly found: Found | null;
      readonly asks: string | null;
      readonly refused: string | null;
    };

/** `back`: the address of the page they borrowed from, where "Leave" brings them back to their own account. */
export interface Looks {
  readonly back: string;
}

export type CopyFailed =
  | 'not an address'
  | 'nothing there'
  | 'nothing to copy'
  | 'no answer'
  | 'unreadable'
  | 'too many people'
  /** Only for somebody without an account here, who had many read one after the other. */
  | 'too often'
  /** Their yes came too late: what was read is forgotten by then. */
  | 'too long ago'
  /** We couldn't ask our own server. */
  | 'not sent';

/** What happened on that account before the copy: Activity, Money and the line of what it was worth hold it too, once it is `here`. */
export interface CopiedPast {
  /** It comes with the copy, or some seconds later while many people copy. `missing`: Hyperliquid didn't give it. */
  readonly state: 'coming' | 'here' | 'missing';
  readonly trades: number;
  /** From here on no trade is missing. Null: there never was an older one, or it isn't here. */
  readonly from: Time | null;
  /** From here on no funding is missing. What a trade came to that was opened before it isn't known. Null: it isn't here. */
  readonly funding: Time | null;
  /** The funding from before that is still being read, and everything else is here. */
  readonly older: boolean;
  /** Trades that didn't come along, in coins and dollars that this exchange doesn't have. */
  readonly left: number;
  /** The whole sentence: "1,612 past trades came along, from 29 Oct on." */
  readonly words: string;
}

export type Copied = Omit<Found, 'history' | 'dollars' | 'trades' | 'orders' | 'coins'> & {
  /** A borrowed balance line returned separately after the temporary reading ends. */
  readonly chart?: Found['history'];
  readonly copied: Time;
  readonly trades: number;
  readonly orders: number;
  readonly coins: number;
  /** Null for a borrowed book: what its owner did before is nobody's past here. */
  readonly past: CopiedPast | null;
};

/** A real, live book from the public chain, for whoever has no address at hand. */
export interface Book {
  readonly id: string;
  /** "Real trades, lately in BTC, HYPE, NVDA and more". This and all below is of when it was picked, up to half an hour ago. */
  readonly words: string;
  readonly worth: Dec;
  readonly trades: number;
  readonly markets: readonly MarketId[];
  readonly noStop: number;
}

/** What somebody asks about a borrowed account: one trade of it, and how far its price moves. Home and the desk ask the same. */
export interface Asked {
  /** Null: nobody chose, and the trade that loses most stands there. */
  readonly market: MarketId | null;
  /** In percent, with its sign: -5 is a fall by 5 %. Null: as things are now. */
  readonly move: number | null;
  /** Every price moves, and not only that of the one trade. */
  readonly all: boolean;
}
/** A public account that somebody looks at, live. What is live and what was read once: `live/copy/shared-account.ts`. */
export interface Borrowed {
  /** Null for one the app lent: whose it is, nobody is told. */
  readonly address: string | null;
  /** When its trades, stops, orders and coins were read. They stand as they were then. The prices go on. */
  readonly at: Time;
  readonly asked: Live<Asked> & { set(next: Asked): void };
  /** Asked for only while somebody watches it, and then once. */
  readonly before?: Live<Before>;
  /** A stop that somebody tries on it. Every figure of this desk goes with it, nothing leaves this page, and Home knows nothing of it. */
  readonly tried?: Live<Tried | null> & {
    set(next: Tried | null): void;
    /** What a price does to the account with this stop in it, before anybody tries it. Null: as it was read. */
    whatIf(of: Tried | null): Plug['whatIf'];
  };
  /** Which of the lent accounts it is, for a question about its past. */
  readonly book?: string | null;
  /** Of a lent one: another one is read, and only `show` puts it in the place of this. */
  another?(back: string): ReturnType<NonNullable<CopyPart['borrow']>>;
  /** The ten minutes that cost it most can be looked for: the room for them finds this account by itself. */
  readonly replays?: true;
}
export interface Tried {
  readonly market: MarketId;
  readonly stop: Dec;
}
/** The order that a tried stop would be. Its id begins with this, so no room says that it stands at the exchange. */
export const TRIED = 'tried:';
/** The stop of this trade is only tried. Nothing here may say that it has one. */
export const onlyTried = (p: { readonly stop: { readonly orderId: string } | null }): boolean => !!p.stop?.orderId.startsWith(TRIED);

/** What a looked-at account did before it was read. Every list begins with the newest. */
export interface Before {
  /** Since then nothing is missing. Null: there never was anything older. */
  readonly from: Time | null;
  /** Trades in futures that began and ended there. `result` is after their fees, and funding isn't in it. */
  readonly closed: readonly {
    readonly id: string;
    readonly market: MarketId;
    readonly side: 'long' | 'short';
    readonly result: Dec;
    /** Of an account that the app lent it is only the day, as it is in UTC. */
    readonly at: Time;
  }[];
  /** Null for an account that the app lent: the public list of trades names both sides, so one exact fill would tell whose it is. */
  readonly fills: readonly Fill[] | null;
}

/**
 * Each press answers with what became of it, once nothing more happens by itself. Null: a newer press took its place, and that one counts.
 * `now` says the same, and what happens on the way.
 */
export interface CopyPart {
  /** What Home shows of an account that was only read: its trades at the prices of now. The active account keeps its own balances and orders. */
  view(plug: Plug, found: Found): Plug;
  /** The same account for the desk, figure for figure what `view` shows at the same moment. Nothing can be reviewed or sent there. */
  desk?(plug: Plug, found: Found): Plug;
  /** While it is `loading` nobody knows yet, which is not "none". */
  readonly now: Live<CopyNow>;
  /** The same for drawing only: until `now` has an answer, that a copy stood here at the last visit, without its address and without what came over. */
  readonly seen?: Live<CopyNow>;
  /** Just the chart of this signed-in copy, even after the public read expires. Never used for a balance or an order. */
  readonly history?: Live<Found['history']>;
  /**
   * The dollars and coins of the trading account were read after the copy was made, so they are the copy's. What lies in their own wallet has another
   * clock, the network's last block, and no copy ever touches it: nothing waits for that.
   */
  readonly stands?: Live<boolean>;
  /** Starts at once and shows itself in `now`. Another address takes the place of one that is still being read. */
  read(from: CopyFrom): Promise<CopyNow | null>;
  /** Their yes, when `asks` stood there. What they had is set aside whole. Pressing twice is one copy. */
  copy(): Promise<CopyNow | null>;
  /** Takes back what was copied. Their account from before is there again, as it was. `yes`: they read `asks` just now, so what they did on it goes too. */
  clear(yes?: boolean): Promise<CopyNow | null>;
  /** We no longer keep the address of the copy that stands here (`made.address` is null from then on). The copy stays. Clearing forgets it as well. */
  forget(): Promise<CopyNow | null>;
  /**
   * One of the lent accounts for somebody signed in, only to look at: read in the name of this tab, so nothing reaches the account they have here,
   * and it never becomes a copy. Nothing stands anywhere before `show`, so that the page it stands on is there first. `clear()` ends it.
   * `back`: the address of the page they are on.
   */
  borrow?(back: string): Promise<{ show(): void } | { readonly words: string }>;
  /** Two or three, picked among those that trade now. The first who looks sees an empty list for up to a minute, while they are picked. */
  readonly books?: Live<readonly Book[]>;
}
