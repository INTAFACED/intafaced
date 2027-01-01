/**
 * THE REST: the journal, a person's own rules, and help. The plug's part for the smaller rooms: `plug.rest`.
 *
 * One question, one answer. What stands somewhere else isn't here again:
 *
 * | A person asks | The one answer |
 * |---|---|
 * | What did this trade earn? | `Trade.result` in `plug.trades`. A journal entry holds that same trade |
 * | How do I trade? | `rest.journal`: the entries, `truth` and `lessons` |
 * | What if I had held to one more rule? | `rest.wouldBe` |
 * | What does a journal say before my first trade? | `rest.tried` |
 * | May I still trade today? | `rest.rules` says why not; `preview` and `review` already say it at the order |
 * | What may a key do, who used it? | `person.keys` and `person.keyUse`. An outside agent only names its key |
 * | What do I pay? | Before a trade: `Preview.fee`. In general: `money.fees` |
 * | Is something broken? | `rest.status` |
 * | Who can help me? | `rest.find`, then `rest.talks` |
 *
 * Orders work as in `person.ts`: `before` says what an order takes away or risks, `do` gives an `Answer`. When that is
 * `asks`, draw the same sheet as everywhere and answer with `person.prove`.
 */
import type { Dec, Draft, Live, MarketId, Order, Position, Side, Time, Trade } from '../plug.ts';
import type { Answer, Before } from './person.ts';

// ---------------------------------------------------------------- the journal

/** One closed trade and what it teaches. It writes itself: nobody fills in anything. */
export interface Entry {
  /** The same trade as in `plug.trades`. */
  trade: Trade;
  /** What is inside `trade.result`. Null when it couldn't be read; the result is known all the same. */
  paid: { exchange: Dec; ours: Dec; /** Both together: what the fees of this trade came to. */ fees: Dec; funding: Dec } | null; // each below zero is paid
  /** The stop and target it was opened with. */
  plan: { stop: Dec | null; target: Dec | null };
  /** What was at risk: from the entry to the first stop. Null without a stop. */
  risk: Dec | null;
  /** The result in risks: "1.8" earned 1.8 times what was at risk. */
  r: Dec | null;
  /** Why there is no `r`, in a few words: "No stop at the start". */
  noR: string | null;
  /** The furthest it stood against the person and for them, in money. Null when the prices of that time are missing. */
  worst: Dec | null;
  best: Dec | null;
  /** How it kept to the plan, worst first. Empty: it kept to it. */
  slips: readonly {
    kind: 'no stop' | 'stop moved away' | 'too soon after a loss' | 'over the day’s limit' | 'lost more than planned';
    words: string;
  }[];
  /**
   * Where the result differs from what was said before: `-risk` + `price` + `fees` + `funding` is the result. Null without a stop, or when the
   * fills are missing. `fees` is only what wasn't said before: `feesAre` is its name, "Extra fees", "Fees saved", or "Fees" when it is all of
   * them. What was paid in all is `paid`, and only that is ever called fees beside a trade.
   */
  gap: { price: Dec; fees: Dec; feesAre: 'Fees' | 'Extra fees' | 'Fees saved'; funding: Dec } | null;
  /** The one reason worth a line in a list, at most four words: "No stop", "Slipped $7.10", "Target". */
  why: string;
  /** What the person wrote about it. */
  note: string | null;
}
/** One group of trades that says something: "Shorts", "SOL", "Held under an hour". */
export interface Lesson {
  id: string;
  of: 'market' | 'side' | 'held' | 'slip' | 'stop' | 'hour' | 'weekday';
  words: string;
  /** Which trades they are, newest first. */
  ids: readonly string[];
  trades: number;
  won: number;
  result: Dec;
}
export interface Journal {
  entries: readonly Entry[]; // newest first
  /** The figures of exactly these entries. Shares and averages are null as long as there is nothing to divide by. */
  sum: {
    trades: number;
    won: number;
    lost: number;
    result: Dec;
    wonShare: Dec | null; // "0.58" is 58 %
    averageWon: Dec | null;
    averageLost: Dec | null;
    /** Won in all for each dollar lost in all. */
    factor: Dec | null;
    averageR: Dec | null;
    /** The result without the two that won most: whether it was a way of trading or two lucky days. Null for fewer than six trades. */
    withoutBest: Dec | null;
    /** What it would have been without the trades a rule would have stopped, and with every loss held to its plan. Null when that can't be said. */
    byThePlan: Dec | null;
  };
  /** The biggest effect first. Groups of fewer than three trades aren't here: they teach nothing yet. */
  lessons: readonly Lesson[];
  /** The one thing worth knowing first: the habit that cost most, else the group that cost most. Null as long as nothing teaches. */
  truth: Lesson | null;
  /** Every day from the first trade to today in the person's own time, also the quiet ones. A trade stands on the day it closed, oldest first. */
  days: readonly { day: Time; result: Dec; trades: readonly { id: string; result: Dec }[] }[];
  /** All 24 hours of the person's day, by when a trade was opened. */
  hours: readonly { hour: number; trades: number; result: Dec }[];
  /** How far back it reaches, and why not further. Trades from before aren't missing by accident. */
  since: Time;
  more: string | null;
}
/** A trade once more: `plug.candles` draws the prices, this says what to mark on them. */
export interface Replay {
  trade: Trade;
  from: Time;
  to: Time;
  marks: readonly { at: Time; price: Dec; what: 'in' | 'out' | 'stop set' | 'target set'; size: Dec | null }[];
}

/** One closed trade as it ran, for drawing only: `t` since it opened, `v` what it would have brought at that moment, all costs taken off. It ends at its result. */
export interface Run {
  trade: string;
  path: readonly { t: number; v: number }[];
}
/** The same trades under one more rule, at the prices of that time. Trades whose prices are missing count as they were. */
export interface WouldBe {
  result: Dec;
  /** Against what it was. */
  change: Dec;
  /** How many of them the rule would have ended earlier. */
  changed: number;
  trades: number;
}
/** A set of closed trades, and everything that can be asked about it. */
export interface Story {
  journal: Live<Journal>;
  replay(trade: string): Live<Replay>;
  /** Only those whose prices are known. */
  runs: Live<readonly Run[]>;
  /** `loss`: none of them loses more than this. `hold`: none is held longer, in milliseconds. Cheap: ask while something is dragged. */
  wouldBe(rule: { loss: Dec | null; hold: number | null }): WouldBe | null;
}

// ---------------------------------------------------------------- the person's own limits

/**
 * What a person holds themselves to. All off until they choose. Tighter counts at once, looser or off a day later (`coming`),
 * because a rule that ends in the heat of the moment is none. Closing, stops, targets and cancels are never held up.
 */
export interface Rules {
  /**
   * The most to lose in a day, from 00:00 UTC: closed trades, fees, funding and what open positions moved since then. Once a hard one is
   * reached, new trades wait until the day is over, also when the loss gets smaller again, and the orders that wait to open something go.
   */
  dayLoss: Rule<{ most: Dec }>;
  /** A pause after a losing trade. */
  pause: Rule<{ minutes: number }>;
  /** The most new trades. */
  count: Rule<{ hour: number | null; day: number | null }>;
  /** Done for now: no new trades until this moment. It can be made later, never sooner. Null: not done. */
  done: Time | null;
  today: {
    /** Lost so far, positive; "0" when up. Null: it couldn't be read. That is never "nothing lost", and a hard rule then holds. */
    lost: Dec | null;
    /** What `lost` counts from: 00:00 UTC, or the moment a copy was made after it, because what came before that another person lost. */
    since?: Time;
    /** New trades so far. Null: nobody counted them, because no rule asks for it, or they couldn't be read. */
    trades: { hour: number; day: number } | null;
    /** When the day begins again. */
    until: Time;
  };
  /** The rule that is met now. `holds`: new trades are refused. Otherwise it only warns. */
  met: { rule: 'dayLoss' | 'pause' | 'count' | 'done'; holds: boolean; words: string; until: Time } | null;
}
export interface Rule<T> {
  now: (T & { hard: boolean }) | null;
  /** What it becomes later; `to: null` is off. */
  coming: { to: (T & { hard: boolean }) | null; at: Time } | null;
}

// ---------------------------------------------------------------- help and status

export interface Topic {
  id: string;
  title: string;
  /** The answer, as short paragraphs. */
  text: readonly string[];
  /** What to do about it right here. */
  go: { words: string; to: 'journal' | 'rules' | 'keys' | 'fees' | 'security' | 'money' | 'desk' | 'a person' } | null;
}
/** What a question is about. The person picks it, or the screen they come from says it: then nobody has to copy numbers. */
export type About = { kind: 'trade' | 'order' | 'move' | 'key' | 'something else'; id: string | null };
/** One conversation with a person of ours, whether it goes back and forth now or over days. */
export interface Talk {
  id: string;
  title: string;
  about: About;
  state: 'waits for us' | 'waits for you' | 'solved' | 'closed';
  lines: readonly {
    id: string;
    at: Time;
    by: 'you' | 'us' | 'system';
    name: string | null;
    words: string;
    state: 'sent' | 'sending' | 'unanswered';
  }[];
  /** Until when our people may look at the account for this, and what they looked at. Nobody can without a yes. */
  look: { until: Time | null; seen: readonly { at: Time; words: string }[] };
  /** When somebody will answer, if we have promised that. Null: we haven't, so nobody says a time. */
  answer: { words: string } | null;
  /** It was solved and may be rated once. */
  rate: 'open' | 'done' | null;
}
/** One fee, whatever it was paid for. */
export interface Paid {
  at: Time;
  /** `trading`: futures and coins. `withdrawals`: taking money out of trading or Spending. `the network`: what a transaction of the wallet cost. */
  for: 'trading' | 'withdrawals' | 'shops' | 'the network';
  /** In dollars, below zero where it was given back. Null: nobody knows, and `why` says it. */
  fee: Dec | null;
  why: string | null;
}
/** A question answered from what is true about this account now. */
export interface Told {
  /** The answer in one line: "$7,353.97 can't leave yet". */
  title: string;
  /** What it is made of. Exact, each from the field that answers it everywhere else. */
  lines: readonly {
    words: string;
    amount?: Dec;
    text?: string;
    bad?: boolean;
    /** Where it lies in the whole, from 0 to 1, so that a screen can draw it without a sum. */ part?: readonly [number, number];
  }[];
  /** The days of the time that was asked about, the oldest first; null where nothing closed. */
  days?: readonly { words: string; amount: Dec | null }[];
  /** The title is one sum of every coin, so it answers no question about one of them, also where a line names that coin. */
  everyCoin?: true;
  /** It tells only of trades that ended in this time ("this week"), and `counts` says so. What was booked then can be another sum. */
  ended?: { when: string; counts: string };
  /** Stands in place of "as it is now": what they have open was read last then, and nobody can say it now. */
  before?: string;
  go: Topic['go'];
  /** The general answer beside it. */
  topic: Topic | null;
  about: About;
}

// ---------------------------------------------------------------- orders

export type RestOrder =
  // own rules: null is off
  /** `from`: today stays as it is, also when it lost more already. Not there: it counts at once. */
  | { do: 'rule'; dayLoss: { most: Dec; hard: boolean; from?: 'tomorrow' } | null }
  | { do: 'rule'; pause: { minutes: number; hard: boolean } | null }
  | { do: 'rule'; count: { hour: number | null; day: number | null; hard: boolean } | null }
  /**
   * No new trades until then, at most 24 hours from now. It counts at once and can't be made shorter. The orders that wait to open
   * something are cancelled, and the answer says what became of each that didn't go. Stops, targets and every way out stay.
   */
  | { do: 'done'; until: Time }
  // help
  | { do: 'ask a person'; words: string; about: About }
  | { do: 'write'; talk: string; words: string }
  | { do: 'let them look'; talk: string; hours: number | null }
  | { do: 'close talk'; talk: string }
  | { do: 'rate'; talk: string; good: boolean; words?: string };

// ---------------------------------------------------------------- the part of the plug

export interface Rest extends Story {
  /**
   * For somebody without a trade of their own: the same trade, opened every eight hours of the last weeks at the real prices, with
   * its stop 2 % away and its target at twice that, held for a day at most. `value` is what each one is worth. Always say that these are nobody's trades.
   */
  tried(market: MarketId, side: Side, value: Dec): Story;
  rules: Live<Rules>;

  /** Answers for words typed into ⌘K or Help, the best first. No words: what most people ask. */
  find(words: string): readonly Topic[];
  /** The same words, answered from this person's own account. Null: nothing of theirs answers it, so `find` does. */
  told(words: string): Told | null;
  /**
   * Whether what `find`, `told` and `uncounted` answer from is here. It comes after the page: until then each of them knows nothing, and a screen says that it
   * is reading instead of "no answer". Reading this asks for it. 'unknown': it didn't come, and the next letter asks again. Absent: it is always here.
   */
  answers?: Live<true>;
  /** Every fee of the days that `told` reaches back to, as Activity counts it. It is only read while somebody watches it: a screen that asks `told` what was paid does. */
  paid: Live<readonly Paid[]>;
  /** Why `told` adds nothing up for a time whose fees were read: what one of them came to in dollars isn't known. Null: that isn't the reason. */
  uncounted(words: string): string | null;
  /** What this person would probably ask now, from what is true about them, the most pressing first. */
  asks: Live<readonly string[]>;

  /** `unknown` for a visitor: help is open to everybody, a conversation needs an address to answer to. */
  talks: Live<readonly Talk[]>;
  /** The pages outside the app, for people and for programs. Null: not there yet, so no screen shows a link. */
  pages: { docs: string | null; terms: string | null };

  before(order: RestOrder): Before;
  do(order: RestOrder): Promise<Answer>;
}
