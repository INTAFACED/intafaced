import { sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueMarket, UserVenuePosition } from '@intafaced/venue-contracts';
import { allowsMarket, EVERY_MARKET, type RunLimits } from './run-limits.js';
import { copyOrderKey, type SignalStore, type TraderTerms } from './signal-store.js';
import type { LiveRunEndReason, LiveRunRecord } from './store.js';
import { fitting, stepWords, traderSteps, UNREAD_MS, type TraderStep, type TraderWants } from './trader-runs.js';
import type { AskTrader } from './trader-wants.js';
import { Unreadable } from './whole-day.js';

/** Between two questions about the same trader. Shorter than from one look to the next, so that each look asks. */
const ASK_AGAIN_MS = 2_000;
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

/** What a run lets this do. Every order goes the way of every other order of a run, with the same limits and the same stop. */
export interface CopyHands {
  /** Everything the run holds, once no order of its own is on its way. */
  readonly open: () => Promise<readonly UserVenuePosition[]>;
  readonly markets: () => Promise<readonly UserVenueMarket[]>;
  readonly priceOf: (symbol: string) => Promise<Amount | null>;
  readonly limits: () => Promise<RunLimits>;
  /** `left`: what new stops may still lose. Null: one of the limits can't be read, and then only ways out go on. */
  readonly room: () => Promise<{ readonly worth: Amount; readonly left: Amount | null }>;
  readonly closes: (position: UserVenuePosition, actionKey: string) => Promise<void>;
  /** Null: the run may open nothing right now. */
  readonly opens: ((step: Opens, actionKey: string) => Promise<CopyOpened>) | null;
  readonly ends: (why: Ends | LiveRunEndReason) => Promise<unknown>;
  readonly log: (kind: string, words: string) => Promise<void>;
  /** Told once, until it answers again. */
  readonly noAnswer: (error: unknown) => Promise<void>;
  readonly answers: () => void;
}

/** Holds what svc-follow says a trader's follower should hold. What it knows of them it asks for again after a restart, so it keeps nothing. */
export class TraderCopy {
  private readonly asked = new Map<string, { readonly at: number; isOpen: boolean }>();
  /** The last answer came late, so the next one isn't waited for. */
  private isSlow = false;
  /** The last answer about each run that fitted what the run held. */
  private readonly told = new Map<string, TraderWants>();
  /** Since when this process looks after a run. Until the first answer the silence counts from here: before that it was another one that asked. */
  private readonly since = new Map<string, number>();
  /** Runs nobody asks for right now: how long their trader had been silent by then, and when that was. */
  private readonly rested = new Map<string, { readonly silentMs: number; readonly at: number }>();
  private readonly looked = new Map<string, number>();

  constructor(
    private readonly deps: {
      readonly asks: AskTrader | null;
      readonly store: Pick<SignalStore, 'answeredOf' | 'noteCopied'>;
      readonly now: () => Date;
    },
  ) {}

  /**
   * Nobody asks about the trader now, and that is no silence of theirs. After a moment it goes on where it was: begun anew each time, it would never
   * end while the exchange stumbles once every few minutes. After longer than the silence may last it begins anew with the next question.
   */
  rests({ runId }: Pick<LiveRunRecord, 'runId'>): void {
    const since = this.since.get(runId);
    if (since === undefined) return;
    const at = this.looked.get(runId) ?? since;
    this.rested.set(runId, { silentMs: Math.max(0, at - Math.max(since, this.told.get(runId)?.asOfMs ?? 0)), at });
    this.told.delete(runId);
    this.since.delete(runId);
  }

  private begins(runId: string): void {
    const now = this.deps.now().getTime();
    this.looked.set(runId, now);
    if (this.since.has(runId)) return;
    const rested = this.rested.get(runId);
    this.rested.delete(runId);
    this.since.set(runId, now - (rested && now - rested.at < UNREAD_MS ? rested.silentMs : 0));
  }

  async step(r: LiveRunRecord, terms: TraderTerms, hands: CopyHands): Promise<void> {
    this.begins(r.runId);
    let open = await hands.open();
    await this.ask(r, terms, { open, hands });
    for (let sent = 0; sent < ORDERS_AT_ONCE; sent += 1) {
      const steps = await this.steps(r, terms, { open, hands });
      for (const step of steps) if (step.does === 'skip') await this.note(r, step, { isSent: false, why: step.why, hands });
      const step = steps.find((one) => one.does !== 'skip' && (one.does !== 'open' || hands.opens !== null));
      if (!step || step.does === 'skip') return;
      if (step.does === 'end') return void (await hands.ends(step));
      if (!(await this.does(r, step, { open, hands }))) return;
      open = await hands.open();
    }
  }

  /** False: there is no more to do in this look. */
  private async does(
    r: LiveRunRecord,
    step: Exclude<TraderStep, Ends | { does: 'skip' }>,
    { open, hands }: { readonly open: readonly UserVenuePosition[]; readonly hands: CopyHands },
  ): Promise<boolean> {
    const actionKey = copyOrderKey(r.runId, step.id, { symbol: step.symbol, step: step.does });
    if (step.does === 'close') {
      const position = open.find((one) => one.symbol === step.symbol);
      if (!position) return false;
      await hands.closes({ ...position, size: step.size }, actionKey);
      const now = (await hands.open()).find((one) => one.symbol === step.symbol);
      const isDone = now?.size !== position.size;
      if (isDone) await hands.log('copied', stepWords(step));
      return isDone;
    }
    const became = (await hands.opens?.(step, actionKey)) ?? { is: 'unsure' };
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
    const says = last ? fitting(last, { followId: terms.followId, held }) : null;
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
      beganMs: Math.max(last?.asOfMs ?? 0, this.since.get(r.runId) ?? 0),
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
    if (last && (last.isOpen || at - last.at < ASK_AGAIN_MS)) return;
    const { asks } = this.deps;
    if (!asks) return hands.noAnswer(new Unreadable('nobody here can say what a trader holds'));
    const held = heldIn(open);
    const { worth, left } = await hands.room();
    const question = { at, isOpen: true };
    this.asked.set(r.runId, question);
    const answered = asks({ followId, worth, left, held: new Map([...held].map(([symbol, size]) => [coinOf(symbol), size])) })
      .then((answer) => {
        const says = fitting(inSymbols(answer), { followId, held });
        if (!says) throw new Unreadable('the answer about the trader leaves out something that is held');
        this.told.set(r.runId, says);
        hands.answers();
      })
      .catch(hands.noAnswer)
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
