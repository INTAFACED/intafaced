import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type { UserVenuePosition } from '@intafaced/venue-contracts';
import { signalQuote } from '@intafaced/contracts/trade-strategy-runs-procedures';
import { claimRow } from '@intafaced/db';
import { add, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  accountName,
  aloneWith,
  isTradedByHand,
  mayStillSend,
  movesOf,
  usesOf,
  type AccountBeside,
  type AccountMove,
  type AccountUse,
} from '../../venue/account-use.js';
import { limitHeldBy, type DailyLossRecord } from '../../venue/daily-loss-limit-store.js';
import { raises, sameLimits, tighter, type Exposure, type LimitRefusal, type Reserved, type RunLimits } from './run-limits.js';
import type { LiveOrderKind, LiveOrderState, LiveRunEndReason, LiveRunState } from './store.js';

/** Raising a limit is a decision for tomorrow, not for the minute in which a run has just lost money. */
export const RAISE_WAITS_MS = 24 * 60 * 60 * 1000;
/** Figures older than this decide nothing: they are read again. */
const FIGURES_LAST_MS = 3_000;
/** How many changes of what was held the lab takes with one question. */
const MOST_CHANGES = 2_000;

export type Target = 'long' | 'short' | 'flat';

export interface RunKey {
  readonly userId: string;
  readonly runId: string;
}
export interface PersonKey {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
}

/** One market, and one size for each trade. What it wants to hold there comes from a strategy of ours or from an alert. */
interface OfAnIdea {
  readonly source: 'strategy' | 'alert';
  readonly symbol: string;
  readonly intervalMs: number;
  /** What one trade is worth, in dollars. */
  readonly orderValue: Amount;
  readonly stopPercent: Amount;
  readonly testId: string | null;
  readonly endsAt?: Date | undefined;
}
/** Every market and every size that a trader has, cut to its person's part by svc-follow. */
interface OfATrader {
  readonly source: 'trader';
  readonly followId: string;
  /** Their whole address, in small letters. */
  readonly trader: string;
  readonly stopPercent: Amount;
  /** What its person named for it. It may hold no more than that says, also once it has made something. */
  readonly money: Amount;
  /** How much it may hold in one market, against the smaller of that money and what its account is worth. */
  readonly perMarket: Amount;
}
interface SinceItBegan extends RunKey {
  readonly baseline: Amount | null;
  readonly wantsFlat: boolean;
  readonly createdAt: Date;
}
export type IdeaTerms = OfAnIdea & SinceItBegan;
export type TraderTerms = OfATrader & SinceItBegan;
export type SignalTerms = IdeaTerms | TraderTerms;
/** `agreed`: what its person was shown and said yes to, word for word. The run keeps it. */
export type NewTerms = OfAnIdea | (OfATrader & { readonly agreed: unknown });

/** What became of a trade of theirs where its order alone doesn't say it: nothing was sent, or less than its person's part. */
export interface Copied {
  readonly tradeId: string;
  readonly symbol: string;
  readonly at: Date;
  readonly isSent: boolean;
  readonly why: string;
}

export interface LimitsNow {
  readonly version: number;
  readonly limits: RunLimits;
  readonly waiting: { readonly limits: RunLimits; readonly effectiveAt: Date } | null;
}

export interface RunSignal {
  readonly quote?: z.infer<typeof signalQuote>;
  readonly candle: Date;
  readonly target: Target;
  readonly receivedAt: Date;
  readonly actedAt: Date | null;
  readonly outcome: string | null;
}

export interface SignalOrder extends RunKey {
  readonly seq: number;
  readonly actionKey: string;
  readonly kind: LiveOrderKind;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  readonly reduceOnly: boolean;
  readonly state: LiveOrderState;
  readonly stopPrice: Amount | null;
  /** What it reserves of every loss limit until `settledAt`. Null: it only makes a position smaller. */
  readonly lossAtStop: Amount | null;
  readonly settledAt: Date | null;
  readonly createdAt: Date;
}
type OrderKey = Pick<SignalOrder, 'userId' | 'runId' | 'seq'>;
/** For each market how many orders of a run were let through, and how many of them have their answer. */
export type OrdersSeen = ReadonlyMap<string, string>;
/** What is open on the account of a run, and which of its orders that already shows. */
export interface Look {
  readonly open: readonly UserVenuePosition[];
  readonly seen: OrdersSeen;
}
export type NewOrder = Omit<SignalOrder, 'seq' | 'state' | 'settledAt'>;

/** What an order is judged on. It counts only while nothing was let through, and no limit changed, since it was read. */
export interface FiguresRead {
  readonly revision: string;
  readonly limitsVersion: number;
  readonly at: Date;
  readonly now: () => Date;
  /** Whether the person's own limit, and whether it was reached, are still what the figures say. */
  readonly isStill: (own: { readonly rule: DailyLossRecord | null; readonly reachedAt: Date | null }) => boolean;
  readonly judge: (reserved: Reserved) => LimitRefusal | null;
  /** Why it came too late to open anything, asked once more in the step that keeps the order. */
  readonly late?: () => string | null;
}

export type Admitted =
  | { readonly is: 'admitted'; readonly order: SignalOrder }
  | { readonly is: 'existing'; readonly order: SignalOrder }
  /** Something newer came in after its signal, so what it wants is not what is wanted any more. */
  | { readonly is: 'overtaken' }
  /** Something was let through, or a limit changed, since the figures were read. They are read again. */
  | { readonly is: 'stale' }
  | { readonly is: 'late'; readonly why: string }
  /** An order of this run has no answer yet, so nobody knows what it holds. It is looked at again once there is one. */
  | { readonly is: 'waits' }
  | { readonly is: 'not_running' }
  | { readonly is: 'refused'; readonly refusal: LimitRefusal };

const Money = z.string().transform((value) => parseAmount(value));
const TermsRow = z.object({
  user_id: z.string(),
  run_id: z.string(),
  stop_percent: Money,
  ends_at: z.date().nullable(),
  baseline: Money.nullable(),
  wants_flat: z.boolean(),
  created_at: z.date(),
  of: z.discriminatedUnion('source', [
    z.object({
      source: z.enum(['strategy', 'alert']),
      symbol: z.string(),
      interval_ms: z.number().int(),
      order_value: Money,
      test_id: z.string().nullable(),
    }),
    z.object({ source: z.literal('trader'), follow_id: z.string(), trader: z.string(), money: Money, per_market: Money }),
  ]),
});
const CopiedRow = z.object({ trade_id: z.string(), symbol: z.string(), at: z.date(), is_sent: z.boolean(), why: z.string() });
const copiedFrom = (one: z.infer<typeof CopiedRow>): Copied => ({
  tradeId: one.trade_id,
  symbol: one.symbol,
  at: one.at,
  isSent: one.is_sent,
  why: one.why,
});
const LimitsRow = z.object({
  version: z.number().int(),
  max_order: Money,
  max_open: Money,
  max_leverage: Money,
  daily_loss: Money,
  total_loss: Money,
  orders_per_minute: z.number().int(),
  markets: z.array(z.string()),
  effective_at: z.date(),
});
const SignalRow = z.object({
  quote: z.unknown().optional(),
  candle: z.date(),
  target: z.enum(['long', 'short', 'flat']),
  received_at: z.date(),
  acted_at: z.date().nullable(),
  outcome: z.string().nullable(),
});
const NextSignalRow = SignalRow.extend({ is_overtaken: z.boolean() });
const HeldRow = z.object({ at: z.date(), is_held: z.enum(['long', 'short', 'flat']) });
const PersonRow = z.object({ revision: z.string(), reached_at: z.date().nullable() });
const OrderRow = z.object({
  user_id: z.string(),
  run_id: z.string(),
  seq: z.number().int(),
  action_key: z.string(),
  kind: z.enum(['strategy', 'manual', 'liquidate']),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  size: Money,
  price: Money,
  reduce_only: z.boolean(),
  state: z.enum(['admitted', 'accepted', 'refused', 'unknown']),
  stop_price: Money.nullable(),
  loss_at_stop: Money.nullable(),
  settled_at: z.date().nullable(),
  created_at: z.date(),
});
const RunRow = z.object({ state: z.string(), next_seq: z.number().int() });

const termsOf = ({ of, ...r }: z.infer<typeof TermsRow>): SignalTerms => {
  const every = {
    userId: r.user_id,
    runId: r.run_id,
    stopPercent: r.stop_percent,
    baseline: r.baseline,
    wantsFlat: r.wants_flat,
    createdAt: r.created_at,
  };
  return of.source === 'trader'
    ? { ...every, source: of.source, followId: of.follow_id, trader: of.trader, money: of.money, perMarket: of.per_market }
    : {
        ...every,
        source: of.source,
        symbol: of.symbol,
        intervalMs: of.interval_ms,
        orderValue: of.order_value,
        testId: of.test_id,
        ...(r.ends_at && { endsAt: r.ends_at }),
      };
};
const sameTerms = (one: NewTerms, other: SignalTerms): boolean => {
  if (one.stopPercent !== other.stopPercent) return false;
  if (one.source === 'trader')
    return (
      other.source === 'trader' &&
      one.followId === other.followId &&
      one.trader === other.trader &&
      one.money === other.money &&
      one.perMarket === other.perMarket
    );
  return (
    other.source === one.source &&
    other.symbol === one.symbol &&
    other.intervalMs === one.intervalMs &&
    other.orderValue === one.orderValue &&
    other.testId === one.testId &&
    other.endsAt?.getTime() === one.endsAt?.getTime()
  );
};
const limitsOf = (r: z.infer<typeof LimitsRow>): RunLimits => ({
  maxOrder: r.max_order,
  maxOpen: r.max_open,
  maxLeverage: r.max_leverage,
  dailyLoss: r.daily_loss,
  totalLoss: r.total_loss,
  ordersPerMinute: r.orders_per_minute,
  markets: r.markets,
});
const quoteOf = (value: unknown) => {
  const read = signalQuote.safeParse(value);
  return read.success ? { quote: read.data } : {};
};
const signalOf = (r: z.infer<typeof SignalRow>): RunSignal => ({
  candle: r.candle,
  target: r.target,
  receivedAt: r.received_at,
  actedAt: r.acted_at,
  outcome: r.outcome,
  ...quoteOf(r.quote),
});
const orderOf = (r: z.infer<typeof OrderRow>): SignalOrder => ({
  userId: r.user_id,
  runId: r.run_id,
  seq: r.seq,
  actionKey: r.action_key,
  kind: r.kind,
  symbol: r.symbol,
  side: r.side,
  size: r.size,
  price: r.price,
  reduceOnly: r.reduce_only,
  state: r.state,
  stopPrice: r.stop_price,
  lossAtStop: r.loss_at_stop,
  settledAt: r.settled_at,
  createdAt: r.created_at,
});

const exposureOf = (o: SignalOrder): Exposure => ({
  symbol: o.symbol,
  notional: notionalOf(o),
  lossAtStop: o.lossAtStop ?? ZERO,
  ...(o.stopPrice !== null && { stop: { isLong: o.side === 'buy', size: o.size, at: o.stopPrice } }),
});
const SCALE = parseAmount('1');
/** Rounded up, like every figure that uses room. */
const notionalOf = ({ size, price }: Pick<SignalOrder, 'size' | 'price'>): Amount => (size * price + SCALE - 1n) / SCALE;

type Db = Sql | TransactionSql;

/** Every order of a run is named after the run, the candle and the step, so whoever comes to the same step finds the same order. */
export const signalOrderKey = (runId: string, candle: Date, step: 'open' | 'close'): string =>
  `algo:order:${runId}:${candle.getTime()}:${step}`;
/** Of a run that follows a trader, after the trade of theirs that it answers. svc-follow numbers those: `follow:<followId>:<n>`. */
/** One trade of theirs opens once. It can close more than once: the copy's own money may carry less later. `sizes`: from what to what a close goes. */
export const copyOrderKey = (
  runId: string,
  tradeId: string,
  { symbol, step, sizes }: { readonly symbol: string; readonly step: 'open' | 'close'; readonly sizes?: string },
) => `algo:order:${runId}:t${tradeId.split(':').at(-1)}:${symbol}:${step}${sizes === undefined ? '' : `:${sizes}`}`;
/** Null: it answers none of their trades. */
export const tradeIdOf = (followId: string, actionKey: string): string | null => {
  const n = /^algo:order:[^:]+:t(\d+):/.exec(actionKey)?.[1];
  return n === undefined ? null : `follow:${followId}:${n}`;
};
/** Why nothing was copied where the order for it was taken back before it left, or turned down. */
export const NEVER_LEFT = 'its order was taken back or refused';
/** Of a signal `s`: the name of the order that opens for it, as `signalOrderKey` says it. */
const entryOf = (db: Db) => db`'algo:order:' || s.run_id || ':' || (extract(epoch FROM s.candle) * 1000)::bigint || ':open'`;
/** Of a signal `s`: something newer was heard, or a way out came in after it or at the same moment, though it is about an earlier time. */
const hasNewer = (db: Db) => db`EXISTS (
  SELECT 1 FROM trade.quant_run_signals f WHERE f.user_id = s.user_id AND f.run_id = s.run_id
    AND (f.candle > s.candle OR (f.target = 'flat' AND f.candle < s.candle AND f.received_at >= s.received_at)))`;

export const startOf = (runId: string): string => `start:${runId}`;

/** What a run came from: a test of an idea, or a trader. Whose follow it is doesn't matter: each device can have made one of its own. */
type Wish =
  | { readonly source: 'trader'; readonly followId: string; /** Left out: not known yet. */ readonly trader?: string }
  | { readonly source: 'strategy' | 'alert'; readonly testId: string | null };
const wishOf = (one: Wish): string | null => (one.source === 'trader' ? (one.trader ?? one.followId.toLowerCase()) : one.testId);

/** `isOver`: it was ended, and still closes something or waits to hear what became of an order. */
export interface SameRun {
  readonly runId: string;
  readonly isOver: boolean;
}

export class SignalStore {
  /** `limitsSql`: the login that may begin a run and set its limits, where `sql` can't (`ideas-login.ts`). Left out: one login does both. */
  constructor(
    private readonly sql: Sql,
    private readonly limitsSql: Sql = sql,
  ) {}

  /**
   * What the person chose, their limits, and the account, which no other run has until this one is over. The same start again changes nothing,
   * and other terms under the same run are not taken. `beside`: the runs of the same test that they saw. Any other one that stands is the answer, so that
   * a press on two devices starts one run, also where both want one more beside those that they saw.
   *
   * A start can end before it gets here and come back at any time. `over`: it was ended meanwhile, so it takes nothing any more. And an account that a
   * later run had meanwhile isn't its own: that one can have left something open there.
   */
  async begin(
    terms: NewTerms & RunKey & { readonly createdAt: Date },
    limits: RunLimits,
    { beside = [], ...account }: AccountBeside & { readonly beside?: readonly string[] },
  ): Promise<'stored' | 'different' | 'in_use' | 'over' | 'closing' | { readonly stands: string }> {
    const { userId, runId, createdAt } = terms;
    const holds = accountName(account);
    const agreed = terms.source === 'trader' ? JSON.stringify(terms.agreed) : null;
    if (!(await this.terms(terms))) {
      const isFree = await this.limitsSql.begin(async (tx) => {
        if (wishOf(terms) !== null) {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.same_test:${userId}:${wishOf(terms)}`}, 0))`;
          const stands = await this.ofSame({ ...terms, beside }, tx);
          if (stands) return stands.isOver ? 'closing' : { stands: stands.runId };
        }
        await aloneWith(tx, account);
        const [its] = await tx<{ is_over: boolean }[]>`
          SELECT state NOT IN ('signing', 'running', 'unknown') AS is_over FROM trade.quant_live_runs
          WHERE user_id = ${userId} AND run_id = ${runId} FOR UPDATE`;
        if (its?.is_over) return 'over' as const;
        // A second press may have reached the first read before we got the lock.
        // Let the common comparison below check the terms and the initial limits.
        const existing = await tx`SELECT 1 FROM trade.quant_signal_runs WHERE user_id = ${userId} AND run_id = ${runId}`;
        if (existing.length) return true;
        const others = (await usesOf(tx, account, createdAt)).filter(({ is, who }) => !(is === 'start' && who === startOf(runId)));
        if (others.length > 0) return false;
        const later = await tx`
          SELECT 1 FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
          WHERE r.venue_id = ${account.venueId} AND lower(r.sub_account) = ${account.subAccount.toLowerCase()} AND s.created_at > ${createdAt} LIMIT 1`;
        if (later.length > 0) return false;
        // From here on the run itself keeps it. Nobody uses it, so whichever run had it before is over.
        await tx`DELETE FROM trade.quant_account_holds WHERE account = ${holds}`;
        // Nothing is open there either, or no start would have been given it: so a copy that had it before holds nothing of its trader's any more.
        await tx`UPDATE trade.quant_signal_runs SET holds_account = NULL, holds_trader = NULL WHERE holds_account = ${holds}`;
        const made = await tx`
          INSERT INTO trade.quant_signal_runs
            (user_id, run_id, source, stop_percent, created_at, holds_account, ${
              terms.source === 'trader'
                ? tx`follow_id, trader, holds_trader, money, per_market, strategy`
                : tx`symbol, interval_ms, order_value, test_id, ends_at`
            })
          VALUES (${userId}, ${runId}, ${terms.source}, ${formatAmount(terms.stopPercent)}, ${createdAt}, ${holds}, ${
            terms.source === 'trader'
              ? tx`${terms.followId}, ${terms.trader}, ${terms.trader}, ${formatAmount(terms.money)}, ${formatAmount(terms.perMarket)}, ${agreed}::text::jsonb`
              : tx`${terms.symbol}, ${terms.intervalMs}, ${formatAmount(terms.orderValue)}, ${terms.testId}, ${terms.endsAt ?? null}`
          })
          ON CONFLICT DO NOTHING RETURNING run_id`;
        if (made.length > 0) await this.addLimits(tx, terms, { version: 1, limits, setAt: createdAt, effectiveAt: createdAt });
        return true;
      });
      if (typeof isFree !== 'boolean') return isFree;
      if (!isFree) return 'in_use';
    }
    const [stored, first] = [await this.terms(terms), await this.versions(this.sql, terms)];
    const same = stored !== null && sameTerms(terms, stored) && first[0] !== undefined && sameLimits(limitsOf(first[0]), limits);
    return same && (agreed === null || (await this.agreedTo(terms, agreed))) ? 'stored' : 'different';
  }

  private async agreedTo({ userId, runId }: RunKey, agreed: string): Promise<boolean> {
    const rows = await this.sql`
      SELECT run_id FROM trade.quant_signal_runs WHERE user_id = ${userId} AND run_id = ${runId} AND strategy = ${agreed}::text::jsonb`;
    return rows.length > 0;
  }

  /**
   * The run of this person that takes over the same test, or follows the same trader, isn't over and isn't one of `beside`: the first of them.
   * Nobody follows one trader twice, so a copy has nothing beside it. One that was ended keeps the trader (`holds_trader`) until its account was seen
   * empty (`letTraderGo`), however it ended: stopped with its trades kept, or without the permission to close them. Until then both would hold the same.
   */
  async ofSame(
    { userId, runId, beside = [], ...wish }: RunKey & Wish & { readonly beside?: readonly string[] },
    db: Sql | TransactionSql = this.sql,
  ): Promise<SameRun | null> {
    const id = wishOf(wish);
    if (id === null) return null;
    const seen = wish.source === 'trader' ? [runId] : [runId, ...beside];
    const goesOn = db`r.state IN ('signing', 'running', 'unknown')`;
    const rows = await db<{ run_id: string; is_over: boolean }[]>`
      SELECT s.run_id::text, NOT ${goesOn} AS is_over FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE s.user_id = ${userId} AND ${
        wish.source === 'trader'
          ? db`(s.follow_id::text = ${wish.followId.toLowerCase()} OR s.trader = ${wish.trader ?? null})`
          : db`s.test_id = ${id}`
      }
        AND s.run_id <> ALL(${seen}::uuid[]) AND ${wish.source === 'trader' ? db`s.holds_trader IS NOT NULL` : goesOn}
      ORDER BY is_over, s.created_at, s.run_id LIMIT 1`;
    return rows[0] ? { runId: rows[0].run_id, isOver: rows[0].is_over } : null;
  }

  /**
   * A copy that is over gives its trader free, once whoever asks has seen its account empty. `isAtRest` was true before that look, and is asked again here:
   * it sends nothing any more, and every order of it has its answer. So nothing can fill after the look.
   */
  async letTraderGo({ userId, runId }: RunKey): Promise<boolean> {
    const gone = await this.sql`
      UPDATE trade.quant_signal_runs s SET holds_trader = NULL FROM trade.quant_live_runs r
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND r.user_id = s.user_id AND r.run_id = s.run_id AND NOT ${mayStillSend(this.sql)}
      RETURNING s.run_id`;
    return gone.length > 0;
  }
  /** The copies that are over and of which svc-follow hasn't heard so. `keeps`: its trader isn't free yet. A follow that somebody goes on with isn't over. */
  async endedCopies(): Promise<readonly (RunKey & { readonly followId: string; readonly keeps: boolean })[]> {
    const rows = await this.sql<{ user_id: string; run_id: string; follow_id: string; keeps: boolean }[]>`
      SELECT s.user_id, s.run_id::text, s.follow_id::text, s.holds_trader IS NOT NULL AS keeps
      FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE s.source = 'trader' AND s.follow_told_at IS NULL AND NOT ${mayStillSend(this.sql)}
        AND NOT EXISTS (
          SELECT 1 FROM trade.quant_signal_runs o JOIN trade.quant_live_runs l USING (user_id, run_id)
          WHERE o.follow_id = s.follow_id AND o.run_id <> s.run_id AND l.state IN ('signing', 'running', 'unknown'))
      ORDER BY keeps, random() LIMIT 100`;
    return rows.map((r) => ({ userId: r.user_id, runId: r.run_id, followId: r.follow_id, keeps: r.keeps }));
  }
  async noteFollowTold({ userId, runId }: RunKey, at: Date): Promise<void> {
    await this.sql`UPDATE trade.quant_signal_runs SET follow_told_at = ${at} WHERE user_id = ${userId} AND run_id = ${runId}`;
  }
  async isAtRest({ userId, runId }: RunKey): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND NOT ${mayStillSend(this.sql)}`;
    return rows.length > 0;
  }

  /** Who uses an account, or the accounts of a person, right now. */
  async uses(where: AccountBeside | Pick<PersonKey, 'userId' | 'venueId'>, at: Date): Promise<readonly AccountUse[]> {
    return usesOf(this.sql, where, at);
  }

  async movesOf(account: AccountBeside): Promise<readonly AccountMove[]> {
    return movesOf(this.sql, account);
  }

  async isTradedByHand(account: AccountBeside & Pick<PersonKey, 'userId'>, at: Date): Promise<boolean> {
    return isTradedByHand(this.sql, account, at);
  }

  /** Keeps an account for a start until its run stands. Only one that nobody else uses, and what a start left behind is nobody's. */
  async hold(account: AccountBeside, { userId, runId, at }: RunKey & { readonly at: Date }): Promise<'held' | 'used'> {
    return this.sql.begin(async (tx) => {
      await aloneWith(tx, account);
      const by = startOf(runId);
      if ((await usesOf(tx, account, at)).some(({ is, who }) => !(is === 'start' && who === by))) return 'used';
      await tx`
        INSERT INTO trade.quant_account_holds (account, user_id, taken_by, moves_money, since) VALUES (${accountName(account)}, ${userId}, ${by}, false, ${at})
        ON CONFLICT (account) DO UPDATE SET user_id = EXCLUDED.user_id, taken_by = EXCLUDED.taken_by, moves_money = false, since = EXCLUDED.since`;
      return 'held';
    });
  }

  /** The start that was being given it is over. */
  async letGo(account: AccountBeside, { runId }: Pick<RunKey, 'runId'>): Promise<void> {
    await this.sql`DELETE FROM trade.quant_account_holds WHERE account = ${accountName(account)} AND taken_by = ${startOf(runId)}`;
  }

  async stillOwnsAccount({ userId, runId }: RunKey): Promise<boolean> {
    const [one] = await this
      .sql`SELECT 1 FROM trade.quant_signal_runs WHERE user_id=${userId} AND run_id=${runId} AND holds_account IS NOT NULL`;
    return Boolean(one);
  }

  /** Those runs of a person that got as far as their terms. One whose start ended before that has asked nobody for a signature. */
  async begun(userId: string): Promise<ReadonlySet<string>> {
    const rows = await this.sql<{ run_id: string }[]>`SELECT run_id::text FROM trade.quant_signal_runs WHERE user_id = ${userId}`;
    return new Set(rows.map((one) => one.run_id));
  }

  async terms({ userId, runId }: RunKey): Promise<SignalTerms | null> {
    const rows = TermsRow.array().parse(
      await this.sql`
        SELECT user_id, run_id, stop_percent::text, ends_at, baseline::text, wants_flat, created_at, jsonb_build_object('source', source, 'symbol', symbol,
          'interval_ms', interval_ms, 'order_value', order_value::text, 'test_id', test_id, 'follow_id', follow_id, 'trader', trader, 'money', money::text,
          'per_market', per_market::text) AS of
        FROM trade.quant_signal_runs WHERE user_id = ${userId} AND run_id = ${runId}`,
    );
    return rows[0] ? termsOf(rows[0]) : null;
  }

  /** Their runs that stand. A start that was turned away leaves its number behind, and nothing of it is on any account. */
  async standing(userId: string): Promise<ReadonlySet<string>> {
    const rows = await this.sql<{ run_id: string }[]>`SELECT run_id::text FROM trade.quant_signal_runs WHERE user_id = ${userId}`;
    return new Set(rows.map((one) => one.run_id));
  }

  /** The strategy as it was tested, or what was agreed about a trader. Written once, before anything trades: it never changes under a run. */
  async keepStrategy({ userId, runId }: RunKey, strategy: unknown): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs SET strategy = ${JSON.stringify(strategy)}::text::jsonb
      WHERE user_id = ${userId} AND run_id = ${runId} AND source = 'strategy' AND strategy IS NULL`;
  }

  async strategy({ userId, runId }: RunKey): Promise<unknown> {
    const rows = await this.sql<{ strategy: unknown }[]>`
      SELECT strategy FROM trade.quant_signal_runs WHERE user_id = ${userId} AND run_id = ${runId}`;
    return rows[0]?.strategy ?? null;
  }

  /** What its account has made before the run begins. It can be asked for again until then, and from then on it stays. */
  async noteBegin({ userId, runId }: RunKey, baseline: Amount): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs s SET baseline = ${formatAmount(baseline)} FROM trade.quant_live_runs r
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND r.user_id = s.user_id AND r.run_id = s.run_id AND r.state = 'signing'`;
  }

  /** The same for a run that trades and has none yet. Written once. */
  async noteBaseline({ userId, runId }: RunKey, baseline: Amount): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs SET baseline = ${formatAmount(baseline)} WHERE user_id = ${userId} AND run_id = ${runId} AND baseline IS NULL`;
  }

  /**
   * It trades no more, every opening that has not left is turned away, and `wantsFlat` says that what is open is still to be closed. All at once, so
   * that nothing in between can forget it. An opening is turned away here or leaves in `mayLeave`: both change its one line, so never both.
   */
  async stop(
    { userId, runId }: RunKey,
    stop: { readonly reason: LiveRunEndReason; readonly at: Date; readonly wantsFlat: boolean },
  ): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const stopped = await tx`
        UPDATE trade.quant_live_runs SET state = 'stopped', end_reason = ${stop.reason}, stopped_at = ${stop.at}, updated_at = now()
        WHERE user_id = ${userId} AND run_id = ${runId} AND state IN ('running', 'unknown') RETURNING run_id`;
      if (stopped.length === 0) return false;
      await tx`UPDATE trade.quant_signal_runs SET wants_flat = ${stop.wantsFlat} WHERE user_id = ${userId} AND run_id = ${runId}`;
      await tx`
        UPDATE trade.quant_live_run_orders SET state = 'refused', settled_at = ${stop.at}
        WHERE user_id = ${userId} AND run_id = ${runId} AND state = 'admitted' AND NOT reduce_only`;
      await this.answerSignals({ userId, runId }, { at: stop.at, isOver: true }, tx);
      return true;
    });
  }

  /** Why it ended, in the words of whoever knew. The first ones count. */
  async noteEnd({ userId, runId }: RunKey, words: string): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs SET end_words = ${words} WHERE user_id = ${userId} AND run_id = ${runId} AND end_words IS NULL`;
  }
  async endWords({ userId, runId }: RunKey): Promise<string | null> {
    const rows = await this.sql<{ end_words: string | null }[]>`
      SELECT end_words FROM trade.quant_signal_runs WHERE user_id = ${userId} AND run_id = ${runId}`;
    return rows[0]?.end_words ?? null;
  }

  // What became of the trades of a trader

  /**
   * Up to when it was known what the trader does, by whatever process saw them last. Something of the run opened since then: they were seen for that.
   * Null: nobody has written it down, or the silence of a run that rested doesn't count.
   */
  async traderSeenAt({ userId, runId }: RunKey): Promise<Date | null> {
    const rows = await this.sql<{ seen_at: Date | null }[]>`
      SELECT CASE WHEN trader_seen_at IS NOT NULL THEN GREATEST(trader_seen_at, (
        SELECT max(created_at) FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND NOT o.reduce_only)) END AS seen_at
      FROM trade.quant_signal_runs s WHERE user_id = ${userId} AND run_id = ${runId}`;
    return rows[0]?.seen_at ?? null;
  }
  async noteTraderSeen({ userId, runId }: RunKey, at: Date | null): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs SET trader_seen_at = ${at === null ? null : this.sql`GREATEST(trader_seen_at, ${at}::timestamptz)`}
      WHERE user_id = ${userId} AND run_id = ${runId}`;
  }

  /** The newest trade of theirs in each market for which an opening was let through, however it ended, unless it was taken back or refused. */
  async openedFor({ userId, runId }: RunKey): Promise<ReadonlyMap<string, number>> {
    const rows = await this.sql<{ symbol: string; n: string }[]>`
      SELECT symbol, max(substring(action_key from ':t([0-9]+):')::bigint)::text AS n FROM trade.quant_live_run_orders
      WHERE user_id = ${userId} AND run_id = ${runId} AND NOT reduce_only AND state <> 'refused' AND action_key ~ ':t[0-9]+:'
      GROUP BY symbol ORDER BY max(created_at) DESC LIMIT 200`;
    return new Map(rows.map(({ symbol, n }) => [symbol, Number(n)]));
  }

  /** The first word about a trade of theirs counts. */
  async noteCopied({ userId, runId }: RunKey, { tradeId, symbol, at, isSent, why }: Copied): Promise<void> {
    await this.sql`
      INSERT INTO trade.quant_run_copied (user_id, run_id, trade_id, symbol, at, is_sent, why)
      VALUES (${userId}, ${runId}, ${tradeId}, ${symbol}, ${at}, ${isSent}, ${why}) ON CONFLICT DO NOTHING`;
  }

  async copied({ userId, runId }: RunKey): Promise<readonly Copied[]> {
    const rows = await this.sql`
      SELECT trade_id, symbol, at, is_sent, why FROM trade.quant_run_copied WHERE user_id = ${userId} AND run_id = ${runId} ORDER BY at, trade_id`;
    return CopiedRow.array().parse(rows).map(copiedFrom);
  }

  /** What a run last did about the trades of the trader it follows: its newest orders and its newest words, the newest first. */
  async lastCopied(
    { userId, runId }: RunKey,
    most: number,
  ): Promise<{ readonly orders: readonly SignalOrder[]; readonly notes: readonly Copied[] }> {
    const [orders, notes] = await Promise.all([
      this.sql`SELECT * FROM trade.quant_live_run_orders
        WHERE user_id = ${userId} AND run_id = ${runId} AND kind = 'strategy' ORDER BY seq DESC LIMIT ${most}`,
      this.sql`SELECT trade_id, symbol, at, is_sent, why FROM trade.quant_run_copied
        WHERE user_id = ${userId} AND run_id = ${runId} ORDER BY at DESC, trade_id DESC LIMIT ${most}`,
    ]);
    return { orders: OrderRow.array().parse(orders).map(orderOf), notes: CopiedRow.array().parse(notes).map(copiedFrom) };
  }

  /** Which of these trades of theirs have had their one order, or their one word why there is none. */
  async answeredOf(
    { userId, runId }: RunKey,
    trades: readonly { readonly tradeId: string; readonly symbol: string }[],
  ): Promise<ReadonlySet<string>> {
    const nameOf = new Map(trades.map(({ tradeId, symbol }) => [copyOrderKey(runId, tradeId, { symbol, step: 'open' }), tradeId]));
    const [orders, words] = await Promise.all([
      this.sql<{ action_key: string }[]>`
        SELECT action_key FROM trade.quant_live_run_orders WHERE user_id = ${userId} AND run_id = ${runId} AND action_key = ANY(${[...nameOf.keys()]})`,
      this.sql<{ trade_id: string }[]>`
        SELECT trade_id FROM trade.quant_run_copied
        WHERE user_id = ${userId} AND run_id = ${runId} AND trade_id = ANY(${trades.map(({ tradeId }) => tradeId)})`,
    ]);
    return new Set([...orders.flatMap((one) => nameOf.get(one.action_key) ?? []), ...words.map((one) => one.trade_id)]);
  }

  /** Once its account went to a later run, whatever is open there is that one's. And one whose permission is gone can close nothing. */
  async wantFlat({ userId, runId }: RunKey, wants: boolean): Promise<void> {
    await this.sql`
      UPDATE trade.quant_signal_runs SET wants_flat = ${wants}
      WHERE user_id = ${userId} AND run_id = ${runId} AND (NOT ${wants} OR (holds_account IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM trade.quant_live_runs r WHERE r.user_id = ${userId} AND r.run_id = ${runId} AND r.permission = 'revoked')))`;
  }

  /** Stopped runs with something left to do: a position to close, an order whose end nobody has read, or a signal that nobody has answered. */
  async unfinished(): Promise<readonly RunKey[]> {
    const rows = await this.sql<{ user_id: string; run_id: string }[]>`
      SELECT s.user_id, s.run_id FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE r.state = 'stopped' AND (s.wants_flat OR EXISTS (
        SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.settled_at IS NULL) OR EXISTS (
        SELECT 1 FROM trade.quant_run_signals t WHERE t.user_id = s.user_id AND t.run_id = s.run_id AND t.acted_at IS NULL))
      ORDER BY s.created_at`;
    return rows.map((r) => ({ userId: r.user_id, runId: r.run_id }));
  }

  /** How many of a person's runs may still send something: they trade, or close what they held, or wait for the end of an order. */
  async working({ userId, venueId, owner }: PersonKey): Promise<number> {
    const [mine, closing] = await Promise.all([
      this.sql<{ run_id: string; trades: boolean }[]>`
        SELECT r.run_id, r.state IN ('signing', 'running', 'unknown') AS trades
        FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
        WHERE r.user_id = ${userId} AND r.venue_id = ${venueId} AND lower(r.owner) = lower(${owner})`,
      this.unfinished(),
    ]);
    const isClosing = new Set(closing.filter((one) => one.userId === userId).map((one) => one.runId));
    return mine.filter((one) => one.trades || isClosing.has(one.run_id)).length;
  }

  // The limits

  private async versions(db: Db, { userId, runId }: RunKey) {
    return LimitsRow.array().parse(
      await db`
        SELECT version, max_order::text, max_open::text, max_leverage::text, daily_loss::text, total_loss::text, orders_per_minute, markets, effective_at
        FROM trade.quant_run_limits WHERE user_id = ${userId} AND run_id = ${runId} ORDER BY version`,
    );
  }

  private async addLimits(
    tx: Db,
    { userId, runId }: RunKey,
    { version, limits, setAt, effectiveAt }: { version: number; limits: RunLimits; setAt: Date; effectiveAt: Date },
  ): Promise<void> {
    await tx`
      INSERT INTO trade.quant_run_limits
        (user_id, run_id, version, max_order, max_open, max_leverage, daily_loss, total_loss, orders_per_minute, markets, set_at, effective_at)
      VALUES (${userId}, ${runId}, ${version}, ${formatAmount(limits.maxOrder)}, ${formatAmount(limits.maxOpen)}, ${formatAmount(limits.maxLeverage)},
        ${formatAmount(limits.dailyLoss)}, ${formatAmount(limits.totalLoss)}, ${limits.ordersPerMinute}, ${[...limits.markets]}, ${setAt}, ${effectiveAt})`;
  }

  private async limitsIn(db: Db, run: RunKey, now: Date): Promise<LimitsNow | null> {
    const all = await this.versions(db, run);
    const holds = all.findLast((v) => v.effective_at.getTime() <= now.getTime());
    if (!holds) return null;
    const waits = all.at(-1);
    const waiting = waits && waits.version > holds.version ? { limits: limitsOf(waits), effectiveAt: waits.effective_at } : null;
    return { version: holds.version, limits: limitsOf(holds), waiting };
  }

  /** The limits it was started with, whatever its person changed since. */
  async firstLimits(run: RunKey): Promise<RunLimits | null> {
    const [first] = await this.versions(this.sql, run);
    return first ? limitsOf(first) : null;
  }

  async limits(run: RunKey, now: Date): Promise<LimitsNow | null> {
    return this.limitsIn(this.sql, run, now);
  }

  /** Whatever is tighter holds at once. Whatever is looser holds in 24 hours, and a change in between ends it. */
  async changeLimits(run: RunKey, to: RunLimits, now: Date): Promise<LimitsNow | null> {
    return claimRow(this.limitsSql, {
      lock: (tx) => tx`SELECT run_id FROM trade.quant_signal_runs WHERE user_id = ${run.userId} AND run_id = ${run.runId} FOR UPDATE`,
      decide: async (rows, tx) => {
        const current = rows.length > 0 ? await this.limitsIn(tx, run, now) : null;
        if (!current) return null;
        const newest = (await this.versions(tx, run)).at(-1)?.version ?? current.version;
        await this.addLimits(tx, run, { version: newest + 1, limits: tighter(current.limits, to), setAt: now, effectiveAt: now });
        if (raises(current.limits, to))
          await this.addLimits(tx, run, {
            version: newest + 2,
            limits: to,
            setAt: now,
            effectiveAt: new Date(now.getTime() + RAISE_WAITS_MS),
          });
        return this.limitsIn(tx, run, now);
      },
    });
  }

  // The signals

  /**
   * The first word about a candle counts. `held`: what was held when the strategy was asked. Where it wants to go on with just that, there is
   * nothing to do: a stop that is hit a moment later stays hit, and nothing is opened again before the next candle.
   *
   * `mayBeOld`: signals that can overtake each other on their way. An entry with something newer before it is never carried out, so it isn't taken
   * in either. They come in one after another, also where two processes hear them: the later one never bears the earlier time.
   */
  async putSignal(
    { userId, runId }: RunKey,
    {
      candle,
      target,
      held = null,
      mayBeOld = false,
    }: Pick<RunSignal, 'candle' | 'target'> & { readonly held?: Target | null; readonly mayBeOld?: boolean },
    now: Date,
  ): Promise<'new' | 'same' | 'different' | 'overtaken' | 'over'> {
    const stays = held === target;
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.signal_run:signals:${userId}:${runId}`}, 0))`;
      const [there] = await tx<{ target: string }[]>`
        SELECT target FROM trade.quant_run_signals WHERE user_id = ${userId} AND run_id = ${runId} AND candle = ${candle}`;
      if (there) return there.target === target ? 'same' : 'different';
      // Shared with `stop`: a run that ends in this moment takes no more, or it ends with this one answered.
      const [run] = await tx<{ state: string }[]>`
        SELECT state FROM trade.quant_live_runs WHERE user_id = ${userId} AND run_id = ${runId} FOR SHARE`;
      if (run?.state === 'stopped' || run?.state === 'abandoned') return 'over';
      const [last] = await tx<{ candle: Date | null; received_at: Date | null }[]>`
        SELECT max(candle) AS candle, max(received_at) AS received_at FROM trade.quant_run_signals WHERE user_id = ${userId} AND run_id = ${runId}`;
      if (mayBeOld && target !== 'flat' && last?.candle && last.candle > candle) return 'overtaken';
      await tx`
        INSERT INTO trade.quant_run_signals (user_id, run_id, candle, target, received_at, side_then, acted_at, outcome)
        VALUES (${userId}, ${runId}, ${candle}, ${target}, GREATEST(${now}::timestamptz, ${last?.received_at ?? null}::timestamptz), ${held},
          ${stays ? now : null}, ${stays ? (target === 'flat' ? 'flat' : 'held') : null})`;
      return 'new';
    });
  }

  async latestSignal({ userId, runId }: RunKey): Promise<RunSignal | null> {
    const rows = SignalRow.array().parse(
      await this.sql`
        SELECT candle, target, received_at, acted_at, outcome FROM trade.quant_run_signals
        WHERE user_id = ${userId} AND run_id = ${runId} ORDER BY candle DESC LIMIT 1`,
    );
    return rows[0] ? signalOf(rows[0]) : null;
  }

  /**
   * What is to be done now. Every way out is carried out, also one that is older than an entry which came in before it: alerts can overtake each
   * other. Of the entries only the newest counts, and none that came in before a way out did or at the same moment.
   */
  async nextSignal({ userId, runId }: RunKey): Promise<(RunSignal & { readonly isOvertaken: boolean }) | null> {
    const rows = await this.sql`
      SELECT s.candle, s.target, s.received_at, s.acted_at, s.outcome, s.target <> 'flat' AND EXISTS (
        SELECT 1 FROM trade.quant_run_signals f
        WHERE f.user_id = s.user_id AND f.run_id = s.run_id AND f.target = 'flat' AND f.candle < s.candle AND f.received_at >= s.received_at
      ) AS is_overtaken
      FROM trade.quant_run_signals s
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND s.acted_at IS NULL AND (s.target = 'flat' OR s.candle = (
        SELECT max(candle) FROM trade.quant_run_signals WHERE user_id = ${userId} AND run_id = ${runId}
      ))
      ORDER BY s.target = 'flat' DESC, s.candle LIMIT 1`;
    const [next] = NextSignalRow.array().parse(rows);
    return next ? { ...signalOf(next), isOvertaken: next.is_overtaken } : null;
  }

  /** Answers every signal that wants to open something and has sent nothing for it. */
  async turnAway({ userId, runId }: RunKey, { at, outcome }: { readonly at: Date; readonly outcome: string }): Promise<void> {
    await this.sql`
      UPDATE trade.quant_run_signals s SET acted_at = ${at}, outcome = ${outcome}
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND s.acted_at IS NULL AND s.target <> 'flat' AND NOT EXISTS (
        SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.action_key = ${entryOf(this.sql)})`;
  }

  /**
   * Says what became of every signal that nothing will be done for any more: what is older than another one, and all of them once the run is over.
   * One whose order has no end yet waits for that.
   */
  async answerSignals(
    { userId, runId }: RunKey,
    { at, isOver }: { readonly at: Date; readonly isOver: boolean },
    db: Db = this.sql,
  ): Promise<void> {
    await db`
      UPDATE trade.quant_run_signals t SET acted_at = ${at}, outcome = became.outcome
      FROM (
        SELECT s.candle, o.seq IS NOT NULL AND o.settled_at IS NULL AS is_open, CASE
          WHEN o.state = 'accepted' THEN 'opened'
          WHEN o.state = 'refused' THEN 'not opened: its order was taken back or refused'
          WHEN ${isOver} THEN CASE WHEN s.target = 'flat' THEN 'it was over' ELSE 'not opened: it was over' END
          ELSE 'not opened: something newer came in after it' END AS outcome
        FROM trade.quant_run_signals s
        LEFT JOIN trade.quant_live_run_orders o ON o.user_id = s.user_id AND o.run_id = s.run_id AND o.action_key = ${entryOf(db)}
        WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND s.acted_at IS NULL
          AND (${isOver} OR (s.target <> 'flat' AND s.candle < (
            SELECT max(candle) FROM trade.quant_run_signals WHERE user_id = ${userId} AND run_id = ${runId})))
      ) became
      WHERE t.user_id = ${userId} AND t.run_id = ${runId} AND t.candle = became.candle AND NOT became.is_open AND t.acted_at IS NULL`;
  }

  async observe({ userId, runId }: RunKey, candle: Date, quote: z.infer<typeof signalQuote>): Promise<void> {
    await this.sql`INSERT INTO trade.quant_signal_quotes(user_id,run_id,candle,observed_at,quote)
      VALUES(${userId},${runId},${candle},${new Date(quote.observedAt)},${this.sql.json(quote)})
      ON CONFLICT(user_id,run_id,candle) DO UPDATE SET observed_at=excluded.observed_at,quote=excluded.quote
      WHERE excluded.observed_at<trade.quant_signal_quotes.observed_at`;
  }

  async signals({ userId, runId }: RunKey, most: number): Promise<readonly RunSignal[]> {
    const rows = await this.sql`
      SELECT candle, target, received_at, acted_at, outcome, q.quote FROM trade.quant_run_signals
      LEFT JOIN trade.quant_signal_quotes q USING (user_id,run_id,candle)
      WHERE user_id = ${userId} AND run_id = ${runId} ORDER BY candle DESC LIMIT ${most}`;
    return SignalRow.array().parse(rows).map(signalOf);
  }

  /** What was held at the closes before this one, the oldest first, and only where it changed. */
  async heldBefore(
    { userId, runId }: RunKey,
    { until, from }: { readonly until: Date; readonly from: Date },
  ): Promise<readonly { readonly at: Date; readonly is: Target }[]> {
    const rows = await this.sql`
      SELECT at, is_held FROM (
        SELECT candle AS at, side_then AS is_held, lag(side_then) OVER (ORDER BY candle) AS was FROM trade.quant_run_signals
        WHERE user_id = ${userId} AND run_id = ${runId} AND side_then IS NOT NULL AND candle >= ${from} AND candle < ${until}
      ) s WHERE was IS DISTINCT FROM is_held ORDER BY at DESC LIMIT ${MOST_CHANGES}`;
    return HeldRow.array()
      .parse(rows)
      .map((one) => ({ at: one.at, is: one.is_held }))
      .toReversed();
  }

  /** Why signals led to nothing, each reason once. */
  async skipped({ userId, runId }: RunKey): Promise<readonly { readonly why: string; readonly times: number }[]> {
    return this.sql<{ why: string; times: number }[]>`
      SELECT outcome AS why, count(*)::int AS times FROM trade.quant_run_signals
      WHERE user_id = ${userId} AND run_id = ${runId} AND outcome LIKE 'not opened:%' GROUP BY outcome ORDER BY times DESC, outcome LIMIT 50`;
  }

  async acted({ userId, runId }: RunKey, candle: Date, { at, outcome }: { readonly at: Date; readonly outcome: string }): Promise<void> {
    await this.sql`
      UPDATE trade.quant_run_signals SET acted_at = ${at}, outcome = ${outcome}
      WHERE user_id = ${userId} AND run_id = ${runId} AND candle = ${candle} AND acted_at IS NULL`;
  }

  // The key for alerts

  async setAlertKey({ userId, runId }: RunKey, sha256: string, at: Date): Promise<void> {
    await this.sql`
      INSERT INTO trade.quant_run_alert_keys (user_id, run_id, key_sha256, made_at) VALUES (${userId}, ${runId}, ${sha256}, ${at})
      ON CONFLICT (user_id, run_id) DO UPDATE SET key_sha256 = excluded.key_sha256, made_at = excluded.made_at`;
  }

  /** False: there was none. */
  async endAlertKey({ userId, runId }: RunKey): Promise<boolean> {
    const gone = await this.sql`DELETE FROM trade.quant_run_alert_keys WHERE user_id = ${userId} AND run_id = ${runId} RETURNING run_id`;
    return gone.length > 0;
  }

  async alertKeySince({ userId, runId }: RunKey): Promise<Date | null> {
    const rows = await this.sql<{ made_at: Date }[]>`
      SELECT made_at FROM trade.quant_run_alert_keys WHERE user_id = ${userId} AND run_id = ${runId}`;
    return rows[0]?.made_at ?? null;
  }

  async runOfAlertKey(sha256: string): Promise<RunKey | null> {
    const rows = await this.sql<{ user_id: string; run_id: string }[]>`
      SELECT user_id, run_id FROM trade.quant_run_alert_keys WHERE key_sha256 = ${sha256}`;
    return rows[0] ? { userId: rows[0].user_id, runId: rows[0].run_id } : null;
  }

  // The person

  async person({ userId, venueId, owner }: PersonKey): Promise<{ readonly revision: string; readonly reachedAt: Date | null }> {
    await this.sql`
      INSERT INTO trade.quant_run_people (user_id, venue_id, owner) VALUES (${userId}, ${venueId}, ${owner}) ON CONFLICT DO NOTHING`;
    const rows = PersonRow.array().parse(
      await this.sql`
        SELECT revision::text, reached_at FROM trade.quant_run_people WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    const row = rows[0];
    if (!row) throw new Error('a person of a run was not stored');
    return { revision: row.revision, reachedAt: row.reached_at };
  }

  /** Keeps the first moment of the day that began at `since`. */
  async noteReached({ userId, venueId, owner }: PersonKey, at: Date, since: Date): Promise<void> {
    await this.sql`
      UPDATE trade.quant_run_people SET reached_at = ${at}
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner} AND (reached_at IS NULL OR reached_at < ${since})`;
  }

  // The orders

  /**
   * One step: whatever is reserved is counted, the order is judged on it, and its own part is reserved, all while the person's row is held. The
   * figures come from the exchange, so they are read before it. They count only while nothing was let through for this person since.
   *
   * What the person does by hand in the same moment is not reserved here: a trade by hand is their own word, one second later it is allowed all the
   * same, and it counts from the next look on.
   */
  async admitOpening(order: NewOrder, person: PersonKey, read: FiguresRead): Promise<Admitted> {
    const judged = async (tx: TransactionSql, { revision, reached_at }: z.infer<typeof PersonRow>): Promise<Admitted | null> => {
      if (await this.isOvertaken(tx, order)) return { is: 'overtaken' };
      const now = read.now();
      // The figures come from the exchange, which can take its time to say them. Up to here nothing is kept or sent.
      const why = read.late?.() ?? null;
      if (why !== null) return { is: 'late', why };
      const [active] = await tx`SELECT 1 FROM trade.quant_signal_runs
        WHERE user_id=${order.userId} AND run_id=${order.runId} AND (ends_at IS NULL OR ends_at > clock_timestamp())`;
      if (!active) return { is: 'not_running' };
      // Asked under the lock on the run, so that of two processes only one ever has an order on its way.
      const [onItsWay] = await tx`SELECT 1 FROM trade.quant_live_run_orders
        WHERE user_id = ${order.userId} AND run_id = ${order.runId} AND settled_at IS NULL LIMIT 1`;
      if (onItsWay) return { is: 'waits' };
      if (revision !== read.revision || now.getTime() - read.at.getTime() > FIGURES_LAST_MS) return { is: 'stale' };
      if ((await this.limitsIn(tx, order, now))?.version !== read.limitsVersion) return { is: 'stale' };
      if (!read.isStill({ rule: await limitHeldBy(tx, person), reachedAt: reached_at })) return { is: 'stale' };
      const reserved = (await this.reservedIn(tx, person)).map((one) => ({ one, exposure: exposureOf(one) }));
      const lately = await tx<{ n: string }[]>`
        SELECT count(*)::text AS n FROM trade.quant_live_run_orders
        WHERE user_id = ${order.userId} AND run_id = ${order.runId} AND NOT reduce_only AND created_at > ${new Date(now.getTime() - 60_000)}`;
      const refusal = read.judge({
        ofRun: reserved.filter(({ one }) => one.runId === order.runId).map(({ exposure }) => exposure),
        ofPerson: reserved.reduce((sum, { exposure }) => add(sum, exposure.lossAtStop), ZERO),
        lastMinute: Number(lately[0]?.n ?? 0),
      });
      return refusal && { is: 'refused', refusal };
    };
    return this.admitted(order, person, { states: ['running'], judged });
  }

  /** What was let through for a run until now, and what of it has its answer. Read before the look at the exchange that a close stands on. */
  async ordersSeen({ userId, runId }: RunKey): Promise<OrdersSeen> {
    return this.seenIn(this.sql, this.sql`user_id = ${userId} AND run_id = ${runId}`);
  }

  private async seenIn(db: Db, where: ReturnType<Sql>): Promise<OrdersSeen> {
    const rows = await db<{ symbol: string; seen: string }[]>`
      SELECT symbol, count(*) || ':' || count(settled_at) AS seen FROM trade.quant_live_run_orders WHERE ${where} GROUP BY symbol`;
    return new Map(rows.map(({ symbol, seen }) => [symbol, seen]));
  }

  /**
   * What only makes a position smaller passes every limit, also on a run that was stopped. It is as large as the position that somebody saw, so it goes
   * only while no order of this run was let through or answered in that market since: another process may have closed it by then, and opened the next one.
   * `isPart`: it closes only some of it, so it also waits until every other order there has its answer. Two of those would close too much together,
   * while two that close all of it still close it once.
   */
  async admitClosing(
    order: NewOrder,
    person: PersonKey,
    { seen, isPart = false }: { readonly seen: OrdersSeen; readonly isPart?: boolean },
  ): Promise<Admitted> {
    const { userId, runId, symbol } = order;
    const judged = async (tx: TransactionSql): Promise<Admitted | null> => {
      const now = await this.seenIn(tx, tx`user_id = ${userId} AND run_id = ${runId} AND symbol = ${symbol}`);
      const here = now.get(symbol);
      const [sent, answered] = here?.split(':') ?? [];
      return here !== seen.get(symbol) || (isPart && sent !== answered) ? { is: 'stale' } : null;
    };
    return this.admitted(order, person, { states: ['running', 'stopped'], judged });
  }

  private async admitted(
    order: NewOrder,
    person: PersonKey,
    {
      states,
      judged,
    }: {
      readonly states: readonly LiveRunState[];
      readonly judged: (tx: TransactionSql, person: z.infer<typeof PersonRow>) => Promise<Admitted | null>;
    },
  ): Promise<Admitted> {
    await this.person(person);
    const { userId, runId } = order;
    return claimRow<z.infer<typeof PersonRow>, Admitted>(this.sql, {
      lock: (tx) => tx`
        SELECT revision::text, reached_at FROM trade.quant_run_people
        WHERE user_id = ${person.userId} AND venue_id = ${person.venueId} AND owner = ${person.owner} FOR UPDATE`,
      decide: async (rows, tx) => {
        const [held] = PersonRow.array().parse(rows);
        if (!held) throw new Error('a person of a run was not stored');
        const run = RunRow.array().parse(
          await tx`SELECT state, next_seq FROM trade.quant_live_runs WHERE user_id = ${userId} AND run_id = ${runId} FOR UPDATE`,
        )[0];
        if (!run) throw new Error(`no live run ${runId}`);
        const [existing] = await this.ordersWhere(tx, tx`o.user_id = ${userId} AND o.action_key = ${order.actionKey}`);
        if (existing) return { is: 'existing', order: existing };
        if (!states.some((state) => state === run.state)) return { is: 'not_running' };
        const no = await judged(tx, held);
        if (no) return no;
        await tx`
          INSERT INTO trade.quant_live_run_orders
            (user_id, run_id, seq, action_key, kind, block, symbol, side, order_type, size, price, reduce_only, state, created_at, stop_price, loss_at_stop)
          VALUES (${userId}, ${runId}, ${run.next_seq}, ${order.actionKey}, ${order.kind}, NULL, ${order.symbol}, ${order.side}, 'market',
            ${formatAmount(order.size)}, ${formatAmount(order.price)}, ${order.reduceOnly}, 'admitted', ${order.createdAt},
            ${order.stopPrice === null ? null : formatAmount(order.stopPrice)}, ${order.lossAtStop === null ? null : formatAmount(order.lossAtStop)})`;
        await tx`UPDATE trade.quant_live_runs SET next_seq = next_seq + 1, updated_at = now() WHERE user_id = ${userId} AND run_id = ${runId}`;
        await tx`
          UPDATE trade.quant_run_people SET revision = revision + 1
          WHERE user_id = ${person.userId} AND venue_id = ${person.venueId} AND owner = ${person.owner}`;
        return { is: 'admitted', order: { ...order, seq: run.next_seq, state: 'admitted', settledAt: null } };
      },
    });
  }

  private async ordersWhere(db: Db, where: ReturnType<Sql>): Promise<readonly SignalOrder[]> {
    const rows = await db`
      SELECT o.user_id, o.run_id, o.seq, o.action_key, o.kind, o.symbol, o.side, o.size, o.price, o.reduce_only, o.state, o.stop_price::text,
        o.loss_at_stop::text, o.settled_at, o.created_at
      FROM trade.quant_live_run_orders o WHERE ${where} ORDER BY o.created_at, o.seq`;
    return OrderRow.array().parse(rows).map(orderOf);
  }

  private async reservedIn(db: Db, { userId, venueId, owner }: PersonKey): Promise<readonly SignalOrder[]> {
    return this.ordersWhere(
      db,
      db`o.user_id = ${userId} AND o.loss_at_stop IS NOT NULL AND o.settled_at IS NULL AND o.run_id IN (
        SELECT run_id FROM trade.quant_live_runs WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner})`,
    );
  }

  /** Every order of this person, on all their runs, that still reserves something. */
  async reserved(person: PersonKey): Promise<readonly SignalOrder[]> {
    return this.reservedIn(this.sql, person);
  }

  /** The orders of a run whose end nobody has read yet. */
  async unsettled({ userId, runId }: RunKey): Promise<readonly SignalOrder[]> {
    return this.ordersWhere(this.sql, this.sql`o.user_id = ${userId} AND o.run_id = ${runId} AND o.settled_at IS NULL`);
  }

  async order({ userId }: Pick<RunKey, 'userId'>, actionKey: string): Promise<SignalOrder | null> {
    return (await this.ordersWhere(this.sql, this.sql`o.user_id = ${userId} AND o.action_key = ${actionKey}`))[0] ?? null;
  }

  /** Every try of one way out: it keeps its name, and each one after the first adds a number. */
  async triesOf({ userId, runId }: RunKey, actionKey: string): Promise<readonly SignalOrder[]> {
    return this.ordersWhere(
      this.sql,
      this
        .sql`o.user_id = ${userId} AND o.run_id = ${runId} AND (o.action_key = ${actionKey} OR starts_with(o.action_key, ${`${actionKey}:`}))`,
    );
  }

  async ordersOf({ userId, runId }: RunKey): Promise<readonly SignalOrder[]> {
    return this.ordersWhere(this.sql, this.sql`o.user_id = ${userId} AND o.run_id = ${runId}`);
  }

  /**
   * Nothing can change this order any more, and whatever it did stands on the account. Only now its part is free, and whoever read the account
   * before that reads it again: their figures may lack what this order did.
   */
  async settle({ userId, runId, seq }: OrderKey, state: 'accepted' | 'refused', at: Date): Promise<void> {
    await this.sql`
      WITH settled AS (
        UPDATE trade.quant_live_run_orders SET state = ${state}, settled_at = ${at}
        WHERE user_id = ${userId} AND run_id = ${runId} AND seq = ${seq} AND settled_at IS NULL RETURNING user_id, run_id
      )
      UPDATE trade.quant_run_people p SET revision = p.revision + 1
      FROM settled JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE p.user_id = r.user_id AND p.venue_id = r.venue_id AND p.owner = r.owner`;
  }

  private async isOvertaken(db: Db, { userId, runId, actionKey }: Pick<SignalOrder, 'userId' | 'runId' | 'actionKey'>): Promise<boolean> {
    const rows = await db`
      SELECT s.candle FROM trade.quant_run_signals s
      WHERE s.user_id = ${userId} AND s.run_id = ${runId} AND ${entryOf(db)} = ${actionKey} AND ${hasNewer(db)}`;
    return rows.length > 0;
  }

  /**
   * The last word before an order is sent. False: it was called off, its run trades no more, or something newer came in after its signal, and it must
   * not leave. A close still may.
   */
  async mayLeave({ userId, runId, seq }: OrderKey): Promise<boolean> {
    const leaves = await this.sql`
      UPDATE trade.quant_live_run_orders o SET state = 'unknown'
      WHERE o.user_id = ${userId} AND o.run_id = ${runId} AND o.seq = ${seq} AND o.state = 'admitted' AND (o.reduce_only OR EXISTS (
        SELECT 1 FROM trade.quant_live_runs r WHERE r.user_id = o.user_id AND r.run_id = o.run_id AND r.state IN ('running', 'unknown'))
        AND EXISTS (SELECT 1 FROM trade.quant_signal_runs t WHERE t.user_id = o.user_id AND t.run_id = o.run_id
          AND (t.ends_at IS NULL OR t.ends_at > clock_timestamp()))
        AND NOT EXISTS (SELECT 1 FROM trade.quant_run_signals s
          WHERE s.user_id = o.user_id AND s.run_id = o.run_id AND ${entryOf(this.sql)} = o.action_key AND ${hasNewer(this.sql)})
        AND NOT EXISTS (SELECT 1 FROM trade.quant_live_halts h JOIN trade.quant_live_runs r USING (user_id, strategy_id)
          WHERE r.user_id = o.user_id AND r.run_id = o.run_id AND h.restored_at IS NULL))
      RETURNING o.seq`;
    return leaves.length > 0;
  }

  /** Takes back an order that was not on its way yet. Of this and `mayLeave` only one is ever true. */
  async callOff({ userId, runId, seq }: OrderKey): Promise<boolean> {
    const turned = await this.sql`
      UPDATE trade.quant_live_run_orders SET state = 'refused'
      WHERE user_id = ${userId} AND run_id = ${runId} AND seq = ${seq} AND state = 'admitted' RETURNING seq`;
    return turned.length > 0;
  }
}
