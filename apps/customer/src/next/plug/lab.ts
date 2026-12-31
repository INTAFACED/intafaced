/**
 * Test an idea: somebody says a trading idea, hears back what was understood, and sees what it would have done after every cost. Every amount and
 * every share comes from the service as exact text. Only the points of a drawn line are plain numbers.
 */
import type { Dec, Live, Step, Time } from '../plug.ts';

/** "BTC": the coin as the service names it. */
export type LabCoin = string;
export type LabStep = Exclude<Step, '1w'>;

/** One place in what somebody wrote, and what there is to say about it. `about`: their own words; null when it is about something that isn't there. */
export interface LabRemark {
  readonly line: number | null;
  readonly about: string | null;
  readonly why: string;
}
/**
 * A refusal in words for a person. `away`: nobody answered. `door`: signing in comes first. `asks`: what wasn't understood, or is missing; it is asked,
 * and never guessed. `understood`: nothing but the stop is missing, and this is the rest as the lab reads it. `seen`: the last days were looked at before,
 * so it can only be tested without a final check. `loses`: each idea of theirs that would lose its final check by this test, because it shows the days
 * that idea keeps closed. `costsNothing`: the days on which the same can be tested and none of them loses anything.
 */
export interface LabNo {
  readonly ok: false;
  readonly words: string;
  readonly away?: true;
  readonly door?: true;
  readonly seen?: true;
  readonly loses?: readonly LabLoser[];
  readonly costsNothing?: LabSpan;
  readonly understood?: readonly string[];
  readonly asks?: readonly LabRemark[];
  readonly offers?: readonly LabOffer[];
}
/** Whole days: from the first until the one after the last begins. */
export interface LabSpan {
  readonly from: Time;
  readonly until: Time;
}
/** `idea`: null while only its name is known. */
export interface LabLoser {
  readonly id: string;
  readonly name: string;
  readonly idea: LabIdea | null;
}
/** A whole idea near theirs that can be tested. It is never exactly what they said, so `changed` always stands beside it. */
export interface LabOffer {
  readonly words: string;
  readonly changed: readonly string[];
  /**
   * How much of it is theirs. `almost`: their own idea, with something left out or decided. `like_it`: a rule of ours stands where theirs couldn't be
   * read. `to_start`: nothing in their words was a rule, so it has nothing of theirs.
   */
  readonly kind: 'almost' | 'like_it' | 'to_start';
}
export type LabAnswer<T> = { readonly ok: true; readonly value: T } | LabNo;

/** What every trade is charged, in hundredths of a percent. Null: nobody has said it, and then nothing can be tested. */
export interface LabRates {
  readonly fee: Dec;
  readonly app: Dec | null;
  readonly spread: Dec | null;
  /** How much worse than the price each order is filled, and how late it arrives: what the test assumes, and says. */
  readonly slips: Dec;
  readonly lateMs: number;
}
/** What the pasted code can't say itself, and what a sentence left out. */
export interface LabSettings {
  readonly coin?: LabCoin;
  readonly step?: LabStep;
  /** How much of the money goes into each trade, in percent. */
  readonly part?: Dec;
  readonly stop?: Dec;
  readonly target?: Dec;
}
/** An idea as it was understood. Nothing is tested before somebody says that this is it. */
export interface LabDraft {
  readonly id: string;
  readonly name: string;
  readonly coin: LabCoin;
  readonly step: LabStep;
  readonly says: readonly string[];
  /** What it left out, or does otherwise than they may think. */
  readonly notes: readonly LabRemark[];
  /** What they never said and the lab filled in, so the page asks for it before the yes. `part` is how much of the money goes into each trade. */
  readonly assumed: readonly ('step' | 'part')[];
  /** How much of the money goes into each trade, in percent. Null: it is an amount in dollars. */
  readonly part: Dec | null;
  readonly rates: LabRates | null;
  /** What the test begins with. `isMoneyNamed`: they said so themselves, and it isn't the usual amount. */
  readonly money: Dec;
  readonly isMoneyNamed: boolean;
  /** The days it will be tested on. The last stretch of them stays closed for the final check. */
  readonly from: Time | null;
  readonly until: Time;
  /** Why it can't be tested now although it was understood. */
  readonly cannot: string | null;
}

/** One number of the idea that can be changed and tested again. */
export interface LabNumber {
  readonly key: string;
  readonly name: string;
  readonly value: Dec;
  readonly unit: '%' | '$' | 'candles' | '';
}
export interface LabPoint {
  readonly t: Time;
  readonly v: number;
}
export interface LabTrade {
  readonly n: number;
  readonly side: 'long' | 'short';
  readonly inAt: Time;
  readonly outAt: Time;
  readonly entry: Dec;
  readonly exit: Dec;
  /** After its own costs. */
  readonly net: Dec;
  /** The same in percent of what the trade was worth. Null: it can't be said. */
  readonly percent: Dec | null;
  /** `broke`: hardly any money was left behind it, so an exchange would have closed it. That is no stop of theirs. */
  readonly ended: 'rule' | 'stop' | 'target' | 'turned' | 'end' | 'broke';
}
export type LabVerdict =
  'broken' | 'lost_money' | 'too_little' | 'maybe_luck' | 'fragile' | 'failed_held_back' | 'not_known' | 'nothing_against_it';
export interface LabCheck {
  readonly name: string;
  readonly state: 'good' | 'watch' | 'bad' | 'not_known';
  readonly says: string;
}
/** `days`: how long each start is looked at, and how much later `endLater` begins. */
export interface LabStarts {
  readonly days: number;
  /** What the same money had come to at the end of the test for whoever began that many days later. */
  readonly endLater: Dec;
  /** On how many days somebody could have begun, and how often the money stood higher and lower that many days after. On the others nothing had traded. */
  readonly all: number;
  readonly up: number;
  readonly down: number;
  /** The start that had lost most by then. Null: none had lost. */
  readonly worst: { readonly day: Time; readonly percent: Dec } | null;
}
export interface LabResult {
  readonly start: Dec;
  readonly end: Dec;
  /** After every cost. */
  readonly net: Dec;
  /** In percent of the start: "-21.4". */
  readonly netPercent: Dec;
  /** Before any cost. What the costs below take from it is exactly `net`. */
  readonly gross: Dec;
  readonly costs: {
    readonly fee: Dec;
    readonly app: Dec;
    readonly spread: Dec;
    readonly slips: Dec;
    readonly late: Dec;
    /** Below zero: it was received. */
    readonly funding: Dec;
  };
  /** The coin itself from the first day to the last, without costs: in percent, and what that makes of the same money. */
  readonly coinPercent: Dec;
  readonly held: Dec;
  readonly fallPercent: Dec;
  readonly fall: Dec | null;
  readonly trades: number;
  readonly won: number;
  /** The most losses one after another, and what they took. */
  readonly row: { readonly trades: number; readonly usd: Dec } | null;
  /** Whether it was more than luck, as far as anybody can tell from this. */
  readonly trust: {
    readonly verdict: LabVerdict;
    readonly says: string;
    readonly checks: readonly LabCheck[];
    /** Of 100 versions that traded as often and as long, but began at random moments, so many did at least as well. Null: nobody can tell. */
    readonly luckIn100: number | null;
    /** False: somebody gave a cost lower than anybody really pays, so the result is better than the truth and nothing may praise it. */
    readonly realCosts: boolean;
  } | null;
  /** How much can be lost, every figure as a positive one. Null: it isn't known. */
  readonly hurts: {
    /** The longest it stayed under an earlier high, and whether it still does. */
    readonly underMs: number;
    readonly stillUnder: boolean;
    /** One trade that ends at its stop, and one whose price jumps five times as far. */
    readonly stop: Dec | null;
    readonly jump: Dec | null;
    /** With its days in another order, one of 20 histories fell at least this much. */
    readonly shuffled: { readonly usd: Dec; readonly percent: Dec } | null;
    /**
     * The day on which the money stood furthest below what it was when that day began, and how far, in percent of it. 'none': no day ever did.
     * Null: the test was made before the lab looked at this.
     */
    readonly day: { readonly at: Time; readonly usd: Dec; readonly percent: Dec } | 'none' | null;
  } | null;
  /**
   * What it would have done for somebody who began on another day. Null: the test is too short, one of its trades never happened, or its money ran out.
   * 'old': the test was made before the lab looked at this.
   */
  readonly starts: LabStarts | 'old' | null;
  readonly skipped: { readonly count: number; readonly why: string | null };
  readonly line: readonly LabPoint[];
  /** The same money in the coin, without any cost of buying it. Null: it can't be drawn; `held` still says what it made or lost. */
  readonly hold: readonly LabPoint[] | null;
  readonly list: readonly LabTrade[];
}
export interface LabTest {
  readonly id: string;
  readonly idea: string;
  readonly kind: 'try' | 'final';
  /** Their how manieth try on this market it was. */
  readonly nr: number;
  readonly coin: LabCoin;
  readonly step: LabStep;
  readonly name: string;
  /** What they typed or pasted, to change it. Null: it isn't known. */
  readonly words: string | null;
  readonly says: readonly string[];
  readonly numbers: readonly LabNumber[];
  /** The numbers that aren't those of its `name` any more, because somebody changed them since. */
  readonly apart: readonly LabNumber[];
  readonly from: Time;
  readonly until: Time;
  readonly rates: LabRates;
  /**
   * What it takes to let exactly this trade by itself. `open`: what they never said, so the test filled it in, and nothing starts before they chose it.
   * Null: it was tried on another coin than the one it names, and stands for that coin only once their words name it.
   */
  readonly asRun: {
    readonly stop: Dec;
    /** Where the test took its profit, in percent, looked at when a candle closed. What trades by itself does the same. Null: nowhere. */
    readonly target: Dec | null;
    readonly open: readonly ('candle' | 'size')[];
    /** What its first trade was worth, in dollars. Null: not known. */
    readonly each: Dec | null;
  } | null;
  /** The prices are made up. The page says so. */
  readonly madeUp: boolean;
  readonly notAPromise: string;
  readonly state:
    | { readonly is: 'running' }
    /** `ours`: it broke here and is no try, so the same can be tested again. */
    | { readonly is: 'failed'; readonly words: string; readonly ours: boolean }
    | { readonly is: 'done'; readonly result: LabResult };
}
/** The days that nobody has looked at. They can be opened once. `spoiled`: another idea has shown some of them since, so this check is lost for good. */
export interface LabKept {
  readonly from: Time;
  readonly until: Time;
  readonly state: 'closed' | 'opened' | 'spoiled' | 'none';
  readonly openedAt: Time | null;
}
export interface LabIdea {
  readonly id: string;
  readonly name: string;
  readonly coin: LabCoin;
  readonly step: LabStep;
  readonly from: Time;
  readonly until: Time;
  readonly kept: LabKept;
  readonly tries: { readonly idea: number; readonly market: number; readonly elsewhere: number };
}
/** One test in the list of an idea. */
export interface LabRow {
  readonly id: string;
  readonly kind: 'try' | 'final';
  readonly nr: number;
  /** The words it tested, which may be others than those the idea began with. Null: not known. */
  readonly name: string | null;
  readonly at: Time;
  readonly state: 'running' | 'done' | 'failed';
  readonly netPercent: Dec | null;
  readonly trades: number | null;
  readonly verdict: LabVerdict | null;
  /** The numbers that set it apart from the try before it. Null: the idea itself was said in another way. */
  readonly apart: readonly LabNumber[] | null;
}
/** The same idea on several markets. The first is where it was tried first. */
export interface LabElsewhere {
  readonly rows: readonly {
    readonly test: string;
    readonly coin: LabCoin;
    readonly net: Dec;
    readonly netPercent: Dec;
    readonly coinPercent: Dec;
    readonly trades: number;
    readonly verdict: LabVerdict;
  }[];
  /** Where it was tried and has no answer: it failed there, or still runs. */
  readonly without: readonly LabCoin[];
  readonly says: readonly string[];
}

/** A test that began. `repeated`: exactly this was tested before, so it is that same test and no new try. */
export interface LabStarted {
  readonly test: string;
  readonly idea: string;
  readonly repeated: boolean;
}

/** `past`: the prices of a coin nobody tested yet are being fetched. `lab`: the lab stopped answering after it was asked, and is asked for the same again. */
export interface LabWait {
  readonly since: Time;
  readonly for: 'past' | 'lab';
  /** How many seconds the lab reckoned with when it began to wait. A guess and no promise, so nothing counts down from it. Null: nobody knows. */
  readonly guess: number | null;
}
/** An idea somebody said yes to that was never tested, because the app was closed while the first prices of its coin were fetched. */
export interface LabUnfinished {
  readonly words: string;
  readonly coin: LabCoin;
}

export interface LabPart {
  /** Another number each time the person who was in leaves: then nothing of theirs may stay in the room. Signing in changes nothing. */
  readonly turn: Live<number>;
  /** What a visitor typed before they went to sign in. It belongs to whoever comes in next, and to nobody after them. */
  carry(words: string): void;
  carried(): string;
  /** What was pressed takes longer than an answer does. Null: nothing waits. */
  readonly waits: Live<LabWait | null>;
  /** A yes of theirs is on its way to its test, in this tab or in another one, also in the moment after a reload when nothing was asked yet. */
  readonly goes: Live<boolean>;
  /** This person's own, the newest first. */
  readonly ideas: Live<readonly LabIdea[]>;
  readonly unfinished: Live<LabUnfinished | null>;
  /** Every test of one idea, the newest first. */
  tests(idea: string): Live<readonly LabRow[]>;
  test(id: string): Live<LabTest>;
  elsewhere(test: string): Live<LabElsewhere>;
  /** Reads an idea back. It tests nothing. `stop`: the words were changed, or they went to something else, while the lab still looked a coin up. */
  read(ask: {
    readonly text: string;
    readonly by: 'words' | 'pine';
    /** Latest complete days, even when an earlier idea protects its final period. Confirm still asks before giving up those days. */
    readonly current?: boolean;
    readonly settings: LabSettings;
    readonly stop?: AbortSignal;
  }): Promise<LabAnswer<LabDraft>>;
  /**
   * Tests what somebody said yes to, with the money the draft begins with. `idea`: it is a changed version of that one, so it counts as one more try of it. `nothingKept`:
   * they were told that these days hold no final check any more, and want to see them all the same. `givesUp`: the ideas that lose their final check by
   * it, after they read what that means (`LabNo.loses`). `days`: only these, so that none does (`LabNo.costsNothing`). `stop`: they took it back while
   * it waited for the past of a coin, so nothing is tested.
   */
  confirm(
    draft: string,
    how?: {
      readonly idea?: string;
      readonly nothingKept?: true;
      readonly givesUp?: readonly string[];
      readonly days?: LabSpan;
      readonly stop?: AbortSignal;
    },
  ): Promise<LabAnswer<LabStarted>>;
  /** The idea of this test with other numbers, by their `key`: one more try. */
  again(test: string, numbers: Readonly<Record<string, Dec>>): Promise<LabAnswer<LabStarted>>;
  /** The one look at the days kept back, with exactly what this test tested. It can't be taken back. */
  final(test: string): Promise<LabAnswer<LabStarted>>;
  /** What this test tested, on another market. `givesUp` as in `confirm`. */
  also(test: string, coin: LabCoin, givesUp?: readonly string[]): Promise<LabAnswer<LabStarted>>;
  /** Deletes an idea for good, with its words, tests and results. How often somebody tried stays, and the answer says so. */
  forget(idea: string): Promise<LabAnswer<{ readonly says: string }>>;
}
