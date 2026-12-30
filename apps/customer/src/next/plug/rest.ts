/**
 * THE REST: the journal, a person's own rules, agents, and help. The plug's part for the smaller rooms: `plug.rest`.
 *
 * One question, one answer. What stands somewhere else isn't here again:
 *
 * | A person asks | The one answer |
 * |---|---|
 * | What did this trade earn? | `Trade.result` in `plug.trades`. A journal entry holds that same trade |
 * | How do I trade? | `rest.journal`: the entries, `truth` and `lessons` |
 * | What if I had held to one more rule? | `rest.wouldBe` |
 * | What does a journal say before my first trade? | `rest.tried` |
 * | What would an agent do with these limits? | `rest.acted` |
 * | May I still trade today? | `rest.rules` says why not; `preview` and `review` already say it at the order |
 * | What do my agents do? | `rest.agents`, and `rest.did()` line by line |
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

// ---------------------------------------------------------------- limits, the person's own and an agent's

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

/** What an agent may do. Every line has to be filled in: an agent without a limit can't be made. */
export interface Limits {
  /** All the money it has. It can lose this and not a cent more: its account stands apart from the person's. */
  money: Dec;
  /** The most one position may be worth. */
  trade: Dec;
  leverage: Dec;
  /** At this loss in a day, open losses and fees included, it closes everything and stops by itself. */
  lossADay: Dec;
  tradesADay: number;
  markets: readonly MarketId[];
  /** Then it closes everything and stops by itself. */
  ends: Time;
  /** Every new trade waits for a yes. */
  asks: boolean;
}

// ---------------------------------------------------------------- agents

/** What it works on. The first four run with us, by rules anybody can read. `assistant` is somebody's own AI, let in with a key. */
export type Job =
  | { as: 'grid'; market: MarketId; from: Dec; to: Dec; steps: number; each: Dec }
  | { as: 'regular'; market: MarketId; each: Dec; every: 'hour' | 'day' | 'week' }
  | { as: 'balance'; targets: readonly { asset: string; share: Dec }[]; every: 'hour' | 'day' | 'week' }
  /** Puts a stop at this distance under what the person holds without one. */
  | { as: 'guard'; distance: Dec }
  | { as: 'assistant'; words: string };

export interface Agent {
  id: string;
  name: string;
  job: Job;
  /** The job in one sentence. */
  words: string;
  limits: Limits;
  /** What it has used of them today. `lost` is null when it couldn't be read, and then it opens nothing. */
  used: { lost: Dec | null; trades: number; until: Time };
  /**
   * `stopping`: the stop is given, and something still has to be confirmed. `stopped`: it can't send anything any more.
   * `ended`: its account is closed and the money is back. `unknown`: we can't reach it, and that is not `stopped`.
   */
  state: 'runs' | 'stopping' | 'stopped' | 'ended' | 'unknown';
  /** Why it stands where it stands: "Reached its loss for today". */
  why: string;
  stopped: { at: Time; by: 'you' | 'its limit' | 'its end' | 'us' } | null;
  /** What its account is worth now, and what it earned since the start, fees included. */
  worth: Dec;
  result: Dec;
  positions: readonly Position[];
  orders: readonly Order[];
  /** What waits for a yes. Only exactly this is sent then. */
  wishes: readonly { id: string; words: string; why: string; draft: Draft; at: Time; until: Time }[];
  /** What still has to be done by the person to finish a stop, such as signing at the exchange. Show it until it is empty. */
  left: readonly { words: string; order: RestOrder }[];
  since: Time;
  /** For an assistant: its key in `person.keys`. */
  key: string | null;
  /** What it had earned at each moment since the start, for drawing only. The last one is now. */
  line: readonly { t: Time; v: number }[];
  /** How it did so far, from its closed trades. Null: nothing closed yet, or it couldn't be read. */
  record: Record | null;
  /** What the exchange's own permission could reach beyond this agent's account. Null: nothing. */
  reaches: string | null;
}

/** An agent's closed trades added up, fees included, and how often it was held back. */
export interface Record {
  trades: number;
  won: number;
  result: Dec;
  since: Time;
  /** The best market first. */
  markets: readonly { market: MarketId; trades: number; won: number; result: Dec }[];
  best: Trade;
  worst: Trade;
  /** The longest row of losses. */
  row: { trades: number; result: Dec; from: Time; to: Time } | null;
  /** Every day since its first trade, the oldest first. */
  days: readonly { at: Time; result: Dec }[];
  /** How often each limit held something back, the most frequent first. `you`: the person said no. */
  held: readonly { limit: keyof Limits | 'you' | 'other'; times: number }[];
}

/** What a simple agent would have done last week inside some limits: at real prices, fees paid, knowing only what came before. Nobody's money. */
export interface Acted {
  /** Its whole rule. */
  words: string;
  days: number;
  result: Dec;
  line: readonly { t: Time; v: number }[];
  /** Also what the limits held back. The newest first. */
  did: readonly Did[];
}

/** What all agents that run can still cost together, whatever they do. `today` is null when one of them couldn't be read. */
export interface Reach {
  today: Dec | null;
  /** All the money they have left. */
  ever: Dec;
  /** What they earned so far, the stopped and ended ones too. */
  result: Dec;
  running: number;
}

/** One thing an agent did, or wanted and wasn't let. Never only the good half. */
export interface Did {
  id: string;
  agent: string;
  at: Time;
  what: 'bought' | 'sold' | 'refused' | 'asked' | 'started' | 'stopped' | 'limits' | 'money' | 'unanswered';
  words: string; // "Bought 0.02 BTC at 88,012"
  /** Its reason, or the limit that stopped it: "Would be 1,200 USDC in one position. You allow 1,000." */
  why: string | null;
  limit: keyof Limits | null;
  market: MarketId | null;
  /** What it earned, when it closed something. */
  result: Dec | null;
}

// ---------------------------------------------------------------- help and status

export interface Topic {
  id: string;
  title: string;
  /** The answer, as short paragraphs. */
  text: readonly string[];
  /** What to do about it right here. */
  go: { words: string; to: 'journal' | 'rules' | 'agents' | 'keys' | 'fees' | 'security' | 'money' | 'desk' | 'a person' } | null;
}
/** What a question is about. The person picks it, or the screen they come from says it: then nobody has to copy numbers. */
export type About = { kind: 'trade' | 'order' | 'move' | 'agent' | 'key' | 'something else'; id: string | null };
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
  for: 'trading' | 'withdrawals' | 'the network';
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

/** One call a program can make. */
export interface Call {
  id: string;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  /** "What you hold and what is free". */
  words: string;
  /** The permission a key needs for it; null: open to everybody. */
  needs: string | null;
  /** What it sends, ready to change. Null: nothing. */
  body: string | null;
}
export interface Replied {
  status: number;
  ms: number;
  body: string;
}

/** Whether everything works. `not known` is never "all fine". */
export interface Status {
  is: 'fine' | 'trouble' | 'down' | 'not known';
  words: string; // "Everything works"
  parts: readonly { name: string; is: 'fine' | 'trouble' | 'down' | 'not known'; at: Time | null }[];
  /** What is broken now, what is planned, and changes to rules or fees before they count. */
  notes: readonly {
    id: string;
    kind: 'broken' | 'planned' | 'change';
    words: string;
    from: Time;
    until: Time | null;
    updates: readonly { at: Time; words: string }[];
  }[];
}

// ---------------------------------------------------------------- orders

export type RestOrder =
  /** Empty words take the note away. */
  | { do: 'note'; trade: string; words: string }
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
  // agents
  | {
      do: 'make agent';
      name: string;
      job: Job;
      limits: Limits;
      /** Its key in `person.keys`, made first. It ends with the agent. */ key?: string;
    }
  | { do: 'change limits'; agent: string; limits: Partial<Limits> }
  /** No more orders, at once and before anything else. Its waiting entries go. `keep` leaves its positions with their stops; `close` closes them too. */
  | { do: 'stop agent'; agent: string | 'all'; positions: 'keep' | 'close' }
  | { do: 'start agent'; agent: string }
  /** Stops it, closes everything and brings the money back. It can't be started again. */
  | { do: 'end agent'; agent: string }
  | { do: 'answer agent'; agent: string; wish: string; yes: boolean }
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
  /** The same for an agent that isn't made yet. Null while the prices aren't here. */
  acted(limits: Limits): Acted | null;
  rules: Live<Rules>;

  agents: Live<readonly Agent[]>; // those that run first
  reach: Live<Reach>;
  /** Where somebody's own assistant finds us: the address to paste beside its key. Null: there is none yet, and the screen says so. */
  door: string | null;
  /** Newest first. Without a name: of all agents. */
  did(agent?: string): Live<readonly Did[]>;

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

  /** What a program can do here, and the address it calls. The answer beside it is a real one. */
  calls: readonly Call[];
  base: string | null;
  /** Asks as this key would. A call it may not make is answered with the refusal the key would get; an order is only checked, never placed. */
  call(call: string, key: string | null, body: string | null): Promise<Replied>;

  /** `unknown` for a visitor: help is open to everybody, a conversation needs an address to answer to. */
  talks: Live<readonly Talk[]>;
  status: Live<Status>;
  /** The pages outside the app, for people and for programs. Null: not there yet, so no screen shows a link. */
  pages: { docs: string | null; status: string | null; terms: string | null };

  /** `takes` also says the most an agent could cost. Show all of it before the press. */
  before(order: RestOrder): Before;
  do(order: RestOrder): Promise<Answer>;
}
