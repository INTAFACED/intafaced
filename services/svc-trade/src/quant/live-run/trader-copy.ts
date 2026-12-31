import { abs, compare, formatAmount, isNegative, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueMarket, UserVenuePosition } from '@intafaced/venue-contracts';
import { openedFor, type CopyMoney } from './copy-money.js';
import { allowsMarket, EVERY_MARKET, type RunLimits } from './run-limits.js';
import { copyOrderKey, type Look, type OrdersSeen, type SignalStore, type TraderTerms } from './signal-store.js';
import type { LiveRunEndReason, LiveRunRecord } from './store.js';
import { fitting, OPENS_BY_MS, stepWords, traderSteps, type TraderStep, type TraderWants } from './trader-runs.js';
import { ANSWERS_WITHIN_MS, type AskTrader } from './trader-wants.js';
import { Unreadable } from './whole-day.js';

/** Between two questions about the same trader. Shorter than from one look to the next, so that each look asks. */
const ASK_AGAIN_MS = 2_000;
/** Nobody asked about a trader for so long. A single look that fails is too short to count. */
const UNSEEN_MS = 60_000;
/** Up to when they are known is written down again after so long. A restart in between counts the silence from a little earlier, never from later. */
const WRITTEN_AGAIN_MS = 10_000;
/** Most answers are here by then and count at once. For a later one nobody waits: it would hold up the limits of every other run. */
const WAITS_MS = 250;
/** So many orders of one run leave in one look, so that the limits of the other runs don't wait for it. */
const ORDERS_AT_ONCE = 5;

/** svc-follow names a market by its coin. What isn't a market of futures by that name keeps its own, and is none here. */
const FUTURE = '-PERP';
export const coinOf = (symbol: string): string => (symbol.endsWith(FUTURE) ? symbol.slice(0, -FUTURE.length) : symbol);
const inSymbols = (says: TraderWants): TraderWants => ({
  ...says,
  wants: says.wants.map((one) => ({ ...one, symbol: `${one.symbol}${FUTURE}` })),
});
const heldIn = (open: readonly UserVenuePosition[]): ReadonlyMap<string, Amount> =>
  new Map(open.map(({ symbol, side, size }) => [symbol, side === 'long' ? size : sub(ZERO, size)]));

/** What became of an opening. `not`: nothing was sent, or the exchange took nothing. `unsure`: nobody knows yet, and the next look goes on. */
export type CopyOpened =
  | { readonly is: 'opened'; /** Why it is smaller than was wanted. */ readonly cut: string | null }
  | { readonly is: 'not'; readonly why: string; /** With that the run is over. */ readonly reached: LiveRunEndReason | null }
  | { readonly is: 'unsure' };
type Opens = Extract<TraderStep, { does: 'open' }>;
type Ends = Extract<TraderStep, { does: 'end' }>;
type Orders = Exclude<TraderStep, Ends | { does: 'skip' }>;

/** Whether this one order explains all that is held differently now. It can have filled in part. */
const explains = (order: Orders | null, before: ReadonlyMap<string, Amount>, held: ReadonlyMap<string, Amount>): boolean =>
  [...new Set([...before.keys(), ...held.keys()])].every((symbol) => {
    const change = sub(held.get(symbol) ?? ZERO, before.get(symbol) ?? ZERO);
    if (change === ZERO) return true;
    if (order?.symbol !== symbol || isNegative(change) !== (order.side === 'sell')) return false;
    return compare(abs(change), order.size) <= 0;
  });

/**
 * One question about a trader. `isFirst`: nobody had asked for longer than a moment before it, so what it says decides, and not the time before.
 * `isPast`: somebody else changed what the run holds since then, another process or its person. They may have known more, so nothing is done by its answer.
 */
interface Question {
  readonly at: number;
  readonly isFirst: boolean;
  isOpen: boolean;
  isPast: boolean;
}

/** What a run lets this do. Every order goes the way of every other order of a run, with the same limits and the same stop. */
export interface CopyHands {
  /** Everything the run holds, and which of its orders that already shows. */
  readonly look: () => Promise<Look>;
  readonly markets: () => Promise<readonly UserVenueMarket[]>;
  readonly priceOf: (symbol: string) => Promise<Amount | null>;
  readonly limits: () => Promise<RunLimits>;
  /** `left`: what new stops may still lose. Null: one of the limits can't be read, and then only ways out go on. */
  readonly room: () => Promise<{ readonly worth: Amount; readonly left: Amount | null } & Pick<CopyMoney, 'own' | 'stays'>>;
  /**
   * `size`: how much of the position goes, counted from the size it had when that was decided. `seen`: of the look that saw it. False: nothing was sent,
   * because something else happened there since.
   */
  readonly closes: (
    position: UserVenuePosition,
    part: { readonly size: Amount; readonly seen: OrdersSeen },
    actionKey: string,
  ) => Promise<boolean>;
  /** `has`: what it held there when this was decided. Null: the run may open nothing right now. */
  readonly opens: ((step: Opens, actionKey: string, has: Amount) => Promise<CopyOpened>) | null;
  readonly ends: (why: Ends | LiveRunEndReason) => Promise<unknown>;
  readonly log: (kind: string, words: string) => Promise<void>;
  /** Told once, until it answers again. */
  readonly noAnswer: (error: unknown) => Promise<void>;
  readonly answers: () => void;
}

/** Holds what svc-follow says a trader's follower should hold. After a restart it asks again, and goes on counting how long nobody has seen them. */
export class TraderCopy {
  private readonly asked = new Map<string, Question>();
  /** The last answer came late, so the next one isn't waited for. */
  private isSlow = false;
  /** The last answer about each run that fitted what the run held. */
  private readonly told = new Map<string, { readonly says: TraderWants; readonly to: Question }>();
  /** What each run held when this process looked last. */
  private readonly left = new Map<string, ReadonlyMap<string, Amount>>();
  /**
   * The first question since the last answer that said something new. The silence counts from here: before it nobody had asked. One asked while nothing
   * was open begins no silence: nothing was in danger, and another process can have seen them since and opened something.
   */
  private readonly unseen = new Map<string, { readonly at: number; readonly isFlat: boolean }>();

  /** Up to when they were known, as it was written down last. Null: nothing stands there. Missing: this process hasn't written or read it yet. */
  private readonly written = new Map<string, number | null>();

  constructor(
    private readonly deps: {
      readonly asks: AskTrader | null;
      readonly store: Pick<SignalStore, 'answeredOf' | 'noteCopied' | 'openedFor' | 'traderSeenAt' | 'noteTraderSeen'>;
      readonly now: () => Date;
    },
  ) {}

  /** The run may do nothing now, so nobody asks about the trader. That is no silence of theirs: once it may again, the five minutes begin then. */
  async rests(r: LiveRunRecord): Promise<void> {
    this.told.delete(r.runId);
    this.unseen.delete(r.runId);
    if (this.written.get(r.runId) === null) return;
    await this.deps.store.noteTraderSeen(r, null);
    this.written.set(r.runId, null);
  }

  private async writes(r: LiveRunRecord, { isExact }: { readonly isExact: boolean }): Promise<void> {
    const [at, last] = [this.told.get(r.runId)?.says.asOfMs, this.written.get(r.runId) ?? 0];
    if (at === undefined || at <= last || (!isExact && at - last < WRITTEN_AGAIN_MS)) return;
    await this.deps.store.noteTraderSeen(r, new Date(at));
    this.written.set(r.runId, at);
  }
  /** What another process knew of them last counts on for something that is open: nobody can say what they did since then. */
  private async goesOnCounting(r: LiveRunRecord): Promise<void> {
    if (this.written.has(r.runId)) return;
    const seen = await this.deps.store.traderSeenAt(r);
    this.written.set(r.runId, seen?.getTime() ?? null);
    if (seen && !this.unseen.has(r.runId)) this.unseen.set(r.runId, { at: seen.getTime(), isFlat: false });
  }
  /** After a rest nothing stands there. While nobody answers, the first question since then is written down in its place, or a restart would begin anew. */
  private async beginsCounting(r: LiveRunRecord): Promise<void> {
    const since = this.unseen.get(r.runId);
    if (!since || since.isFlat || this.told.has(r.runId) || this.written.get(r.runId) !== null) return;
    await this.deps.store.noteTraderSeen(r, new Date(since.at));
    this.written.set(r.runId, since.at);
  }

  /** The same rule by which `traderSteps` opens nothing any more, for whoever is told that. Null: there is no answer here, and then nothing opens either. */
  sees({ runId }: Pick<LiveRunRecord, 'runId'>): { readonly upTo: string; readonly opens: boolean } | null {
    const last = this.told.get(runId)?.says;
    return last ? { upTo: new Date(last.asOfMs).toISOString(), opens: this.deps.now().getTime() - last.asOfMs <= OPENS_BY_MS } : null;
  }

  async step(r: LiveRunRecord, terms: TraderTerms, hands: CopyHands): Promise<void> {
    let look = await hands.look();
    this.finds(r, look.open, null);
    await this.ask(r, terms, { open: look.open, hands });
    for (let sent = 0; sent < ORDERS_AT_ONCE; sent += 1) {
      const steps = await this.steps(r, terms, { open: look.open, hands });
      for (const step of steps) if (step.does === 'skip') await this.note(r, step, { isSent: false, why: step.why, hands });
      const step = steps.find((one) => one.does !== 'skip' && (one.does !== 'open' || hands.opens !== null));
      if (!step || step.does === 'skip') return;
      if (step.does === 'end' && step.why === 'trader_unread' && this.waitsForFirst(r)) return;
      if (step.does === 'end') return void (await hands.ends(step));
      if (!(await this.does(r, step, { look, hands }))) return;
      look = await hands.look();
      this.finds(r, look.open, step);
    }
  }

  /**
   * Two processes can look after the same run for a while, and one of them can have heard of a newer trade than the other. So a word counts only for as
   * long as nothing but the orders of this process changed what is held. `order`: the one it sent since it looked last.
   */
  private finds(r: LiveRunRecord, open: readonly UserVenuePosition[], order: Orders | null): void {
    const [before, held] = [this.left.get(r.runId), heldIn(open)];
    this.left.set(r.runId, held);
    if (!before || explains(order, before, held)) return;
    for (const question of [this.asked.get(r.runId), this.told.get(r.runId)?.to]) if (question) question.isPast = true;
  }

  private waitsForFirst({ runId }: LiveRunRecord): boolean {
    const last = this.asked.get(runId);
    return last !== undefined && last.isFirst && last.isOpen && this.deps.now().getTime() - last.at < ANSWERS_WITHIN_MS;
  }

  /** False: there is no more to do in this look. */
  private async does(
    r: LiveRunRecord,
    step: Orders,
    { look: { open, seen }, hands }: { readonly look: Look; readonly hands: CopyHands },
  ): Promise<boolean> {
    const { id, symbol } = step;
    const has = heldIn(open).get(symbol) ?? ZERO;
    if (step.does === 'close') {
      const position = open.find((one) => one.symbol === step.symbol);
      if (!position) return false;
      const sizes = `${formatAmount(position.size)}-${formatAmount(sub(position.size, step.size))}`;
      if (!(await hands.closes(position, { size: step.size, seen }, copyOrderKey(r.runId, id, { symbol, step: 'close', sizes }))))
        return false;
      const now = (await hands.look()).open.find((one) => one.symbol === step.symbol);
      const isDone = now?.size !== position.size;
      if (isDone) await hands.log('copied', stepWords(step));
      return isDone;
    }
    const became = (await hands.opens?.(step, copyOrderKey(r.runId, id, { symbol, step: 'open' }), has)) ?? { is: 'unsure' };
    if (became.is === 'unsure') return false;
    if (became.is === 'not') {
      await this.note(r, step, { isSent: false, why: became.why, hands });
      if (became.reached !== null) await hands.ends(became.reached);
      return became.reached === null;
    }
    if (became.cut === null) await hands.log('copied', stepWords(step));
    else await this.note(r, step, { isSent: true, why: became.cut, hands });
    return true;
  }

  private async note(
    r: LiveRunRecord,
    { id, symbol }: { readonly id: string; readonly symbol: string },
    { isSent, why, hands }: { readonly isSent: boolean; readonly why: string; readonly hands: CopyHands },
  ): Promise<void> {
    await this.deps.store.noteCopied(r, { tradeId: id, symbol, at: this.deps.now(), isSent, why });
    await hands.log('copied', isSent ? `${symbol}: copied smaller, ${why}.` : `${symbol}: not copied, ${why}.`);
  }

  private async steps(
    r: LiveRunRecord,
    terms: TraderTerms,
    { open, hands }: { readonly open: readonly UserVenuePosition[]; readonly hands: CopyHands },
  ): Promise<readonly TraderStep[]> {
    const held = heldIn(open);
    const last = this.told.get(r.runId);
    // Read together with it: a late answer can arrive while the rest is read, and then what was known before it isn't a silence. Neither is an answer that
    // doesn't know all that is held, or that somebody else has acted after. The next look asks anew.
    const askedMs = this.unseen.get(r.runId)?.at ?? last?.says.asOfMs ?? this.deps.now().getTime();
    const says = last && !last.to.isPast ? fitting(last.says, { followId: terms.followId, held }) : null;
    const changed = (says?.wants ?? []).filter((one) => one.size !== (held.get(one.symbol) ?? ZERO));
    const [answered, limits, markets, prices] = await Promise.all([
      this.deps.store.answeredOf(
        r,
        changed.map(({ id, symbol }) => ({ tradeId: id, symbol })),
      ),
      hands.limits(),
      changed.length === 0 ? [] : hands.markets(),
      Promise.all(changed.map(async ({ symbol }) => [symbol, await hands.priceOf(symbol).catch(() => null)] as const)),
    ]);
    const priceOf = new Map(prices);
    return traderSteps({
      followId: terms.followId,
      nowMs: this.deps.now().getTime(),
      held,
      says,
      askedMs,
      answered,
      markets: limits.markets.includes(EVERY_MARKET)
        ? markets.filter((one) => one.kind === 'perpetual').map((one) => one.symbol)
        : markets.map((one) => one.symbol).filter((symbol) => allowsMarket(limits, symbol)),
      smallest: (symbol) => {
        const [dollars, price] = [markets.find((one) => one.symbol === symbol)?.minOrderNotional ?? null, priceOf.get(symbol) ?? null];
        return dollars === null || price === null ? null : { dollars, price };
      },
    });
  }

  private async ask(
    r: LiveRunRecord,
    { followId }: TraderTerms,
    { open, hands }: { readonly open: readonly UserVenuePosition[]; readonly hands: CopyHands },
  ): Promise<void> {
    const at = this.deps.now().getTime();
    const last = this.asked.get(r.runId);
    if (last && !last.isPast && (last.isOpen || at - last.at < ASK_AGAIN_MS)) return;
    if (open.length > 0) await this.goesOnCounting(r);
    if (this.unseen.get(r.runId)?.isFlat !== false) this.unseen.set(r.runId, { at, isFlat: open.length === 0 });
    if (open.length > 0) await this.beginsCounting(r);
    const { asks } = this.deps;
    if (!asks) return hands.noAnswer(new Unreadable('nobody here can say what a trader holds'));
    const held = heldIn(open);
    const withDollars = new Map(open.map((one) => [one.symbol, { size: held.get(one.symbol) ?? ZERO, dollars: openedFor(one) }] as const));
    const [{ worth, own, stays, left }, opened] = await Promise.all([hands.room(), this.deps.store.openedFor(r)]);
    const isFirst = !last || at - last.at > UNSEEN_MS || (last.isPast && last.isFirst);
    const question: Question = { at, isFirst, isOpen: true, isPast: false };
    this.asked.set(r.runId, question);
    const byCoin = <T>(all: ReadonlyMap<string, T>) => new Map([...all].map(([symbol, one]) => [coinOf(symbol), one]));
    const answered = asks({ followId, worth, own, stays, left, held: byCoin(withDollars), opened: byCoin(opened) })
      .then(async (answer) => {
        // Another question is asked in its place, and that one's answer counts.
        if (question.isPast) return;
        const says = fitting(inSymbols(answer), { followId, held });
        if (!says) throw new Unreadable('the answer about the trader leaves out something that is held');
        // After a restart the first answer can be the old one that another process had already, or one a little newer than what that one wrote down. So
        // the silence counts on from what it says, and that is written down as it is, or each restart would count anew.
        const [before, written] = [this.told.get(r.runId)?.says.asOfMs, this.written.get(r.runId) ?? 0];
        if (before === undefined && written > 0)
          this.unseen.set(r.runId, { at: Math.max(says.asOfMs, written), isFlat: open.length === 0 });
        else if (says.asOfMs > (before ?? 0)) this.unseen.delete(r.runId);
        this.told.set(r.runId, { says, to: question });
        hands.answers();
        await this.writes(r, { isExact: before === undefined });
      })
      .catch(async (error: unknown) => {
        if (question.isPast) return;
        await this.writes(r, { isExact: true }).catch(() => undefined);
        await hands.noAnswer(error);
      })
      .finally(() => {
        question.isOpen = false;
        this.isSlow = this.deps.now().getTime() - at > WAITS_MS;
      });
    if (this.isSlow) return;
    let timer: NodeJS.Timeout | undefined;
    const isHere = await Promise.race([
      answered.then(() => true),
      new Promise<false>((go) => (timer = setTimeout(() => go(false), WAITS_MS))),
    ]);
    clearTimeout(timer);
    this.isSlow = !isHere;
  }
}
