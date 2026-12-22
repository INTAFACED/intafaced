/**
 * THE REST: the journal, a person's own rules, agents, and help. The plug's part for the smaller rooms: `plug.rest`.
 *
 * One question, one answer. What stands somewhere else isn't here again:
 *
 * | A person asks | The one answer |
 * |---|---|
 * | What did this trade earn? | `Trade.result` in `plug.trades`. A journal entry holds that same trade |
 * | How do I trade? | `rest.journal`: the entries and `lessons` |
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
import type { Dec, Draft, Live, MarketId, Order, Position, Time, Trade } from '../plug.ts';
import type { Answer, Before } from './person.ts';

// ---------------------------------------------------------------- the journal

/** One closed trade and what it teaches. It writes itself: nobody fills in anything. */
export interface Entry {
  /** The same trade as in `plug.trades`. */
  trade: Trade;
  /** What is inside `trade.result`. Null when it couldn't be read; the result is known all the same. */
  paid: { exchange: Dec; ours: Dec; funding: Dec } | null; // each below zero is paid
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
}
/** One group of trades that says something: "Shorts", "SOL", "Held under an hour". */
export interface Lesson {
  id: string;
  of: 'market' | 'side' | 'held' | 'slip';
  words: string;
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
    /** What the same trades would have earned with every slip left out or held to its plan. Null when that can't be said. */
    byThePlan: Dec | null;
  };
  /** The biggest effect first. Groups of fewer than three trades aren't here: they teach nothing yet. */
  lessons: readonly Lesson[];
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

// ---------------------------------------------------------------- limits, the person's own and an agent's

/**
 * What a person holds themselves to. All off until they choose. Tighter counts at once, looser or off a day later (`coming`),
 * because a rule that ends in the heat of the moment is none. Closing, stops, targets and cancels are never held up.
 */
export interface Rules {
  /** The most to lose in a day, fees included, from 00:00 UTC. */
  dayLoss: Rule<{ most: Dec }>;
  /** A pause after a losing trade. */
  pause: Rule<{ minutes: number }>;
  /** The most new trades. */
  count: Rule<{ hour: number | null; day: number | null }>;
  today: {
    /** Lost so far, positive; "0" when up. Null: it couldn't be read. That is never "nothing lost", and a hard rule then holds. */
    lost: Dec | null;
    trades: { hour: number; day: number };
    /** When the day begins again. */
    until: Time;
  };
  /** The rule that is met now. `holds`: new trades are refused. Otherwise it only warns. */
  met: { rule: 'dayLoss' | 'pause' | 'count'; holds: boolean; words: string; until: Time } | null;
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
  /** At this loss in a day it stops by itself. */
  lossADay: Dec;
  tradesADay: number;
  markets: readonly MarketId[];
  /** It stops by itself then. */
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
  /** What the exchange's own permission could reach beyond this agent's account. Null: nothing. */
  reaches: string | null;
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
  // own rules: null is off
  | { do: 'rule'; dayLoss: { most: Dec; hard: boolean } | null }
  | { do: 'rule'; pause: { minutes: number; hard: boolean } | null }
  | { do: 'rule'; count: { hour: number | null; day: number | null; hard: boolean } | null }
  // agents
  | { do: 'make agent'; name: string; job: Job; limits: Limits }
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

export interface Rest {
  journal: Live<Journal>;
  replay(trade: string): Live<Replay>;
  rules: Live<Rules>;

  agents: Live<readonly Agent[]>; // those that run first
  /** Newest first. Without a name: of all agents. */
  did(agent?: string): Live<readonly Did[]>;

  /** Answers for words typed into ⌘K or Help, the best first. No words: what most people ask. */
  find(words: string): readonly Topic[];
  /** `unknown` for a visitor: help is open to everybody, a conversation needs an address to answer to. */
  talks: Live<readonly Talk[]>;
  status: Live<Status>;
  /** The pages outside the app, for people and for programs. Null: not there yet, so no screen shows a link. */
  pages: { docs: string | null; status: string | null; terms: string | null };

  /** `takes` also says the most an agent could cost. Show all of it before the press. */
  before(order: RestOrder): Before;
  do(order: RestOrder): Promise<Answer>;
}
