import { claimRow, type Queryable } from '@intafaced/db';
import { add, div, formatAmount, mul, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { CLOSE_EVENT, spotOrderMove } from './order-status.js';
import type { OptionContractTerms, OptionQuoteSource } from './options-outside-quotes.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import { TradeError, type Market, type TimeInForce } from './types.js';

/**
 * The paper options book: a paper balance per account, the hold each open paper option order takes from it, fills
 * against the contract's own quote, the paper positions they open, and their settlement at expiry.
 *
 * Paper only. Every figure here is svc-trade's own practice figure in its own tables: nothing is posted to the ledger,
 * no real balance is read or changed, and no order reaches the matching engine. The starting amount is the owner's
 * (`TRADE_PAPER_OPTIONS_START_BALANCE`): blank refuses by name; a labelled TEST amount stands in on test stacks only.
 *
 * Buying power is the account's cash less the holds of its paper orders that are still open on `trade.orders`. A
 * cancel or an expiry closes the order row and the hold is gone with it: there is no separate release to strand.
 */

const PAPER_OPTIONS_BALANCE_UNSET = 'trade.paper_options_balance_unset' as const;
const PAPER_OPTIONS_BUYING_POWER = 'trade.paper_options_buying_power' as const;
const PAPER_OPTION_NO_POSITION = 'trade.paper_option_no_position' as const;
const PAPER_OPTION_TERMS_INCOMPLETE = 'trade.paper_option_terms_incomplete' as const;
const PAPER_OPTION_EXPIRED = 'trade.paper_option_expired' as const;
const PAPER_OPTION_NOT_MARKETABLE = 'trade.paper_option_not_marketable' as const;
const PAPER_OPTION_POST_ONLY = 'trade.paper_option_post_only' as const;
const PAPER_OPTION_ASSET_MISMATCH = 'trade.paper_option_asset_mismatch' as const;
/** The time-in-force a paper option order takes: rest (GTC), fill now or refuse (IOC, FOK: no depth, so the same), rest only (PO). */
/** The one quote asset the paper options balance is kept in; a contract quoted in another is refused, never mixed. */
const PAPER_OPTIONS_ASSET = 'USDC';
const PAPER_OPTION_TIFS: readonly TimeInForce[] = ['GTC', 'IOC', 'FOK', 'PO'];

/** Where the underlying's mark at an expiry comes from. Null: not known (yet); the position waits, nothing is invented. */
export interface PaperOptionMarkSource {
  markAt(underlying: string, at: Date): Promise<Amount | null>;
}

export const NO_PAPER_OPTION_MARKS: PaperOptionMarkSource = { markAt: async () => null };

const decimalText = z.string().regex(/^\d+(\.\d{1,18})?$/, 'an unsigned decimal string');

/**
 * `TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS`: a JSON object of TEST marks by underlying, for settling the test stacks'
 * paper contracts. Blank is none. Refused at boot unless the raw APP_ENV is exactly dev or test.
 */
export function parsePaperOptionTestMarks(raw: string, appEnv: string | undefined): PaperOptionMarkSource {
  if (raw.trim() === '') return NO_PAPER_OPTION_MARKS;
  if (appEnv !== 'dev' && appEnv !== 'test') {
    throw new Error(
      `TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS holds TEST figures and is refused outside APP_ENV dev or test (got ${appEnv ?? 'unset'})`,
    );
  }
  const parsed = z.record(z.string(), decimalText).parse(JSON.parse(raw));
  const marks = new Map(Object.entries(parsed).map(([k, v]) => [k, parseAmount(v)]));
  return { markAt: async (underlying) => marks.get(underlying) ?? null };
}

/**
 * `TRADE_PAPER_OPTIONS_START_BALANCE`: the paper starting amount, a decimal string. Blank is unset (every paper option
 * order and read refuses by name). A value outside APP_ENV dev or test is the owner's.
 */
export function parsePaperOptionsStartBalance(raw: string): Amount | null {
  const value = raw.trim();
  if (value === '') return null;
  if (!decimalText.safeParse(value).success) {
    throw new Error('TRADE_PAPER_OPTIONS_START_BALANCE must be an unsigned decimal string, or blank');
  }
  return parseAmount(value);
}

export interface PaperOptionsConfig {
  readonly startBalance: Amount | null;
  readonly quotes: OptionTestQuotes;
  /**
   * The outside options market whose quote the chain shows in place of a TEST figure (`TRADE_OPTIONS_QUOTE_SOURCE`):
   * a paper order fills against, and a position is marked at, the same quote the chain shows. Absent: the TEST figures.
   */
  readonly outside?: OptionQuoteSource | null;
  readonly marks: PaperOptionMarkSource;
}

/** The bid and ask a contract fills against: the ones the chain shows. */
interface PaperQuote {
  readonly bid: string | null;
  readonly ask: string | null;
}

export interface PaperOptionsAccount {
  readonly asset: string;
  readonly startBalance: string;
  readonly cash: string;
  readonly held: string;
  readonly buyingPower: string;
  /** Every figure here is paper: never a real balance. */
  readonly paper: true;
}

export interface PaperOptionPosition {
  readonly marketId: string;
  readonly symbol: string;
  readonly underlying: string;
  readonly type: 'call' | 'put';
  readonly strike: string;
  readonly expiry: string;
  readonly side: 'long';
  readonly qty: string;
  readonly contractSize: string;
  readonly avgPrice: string;
  readonly cost: string;
  readonly realized: string;
  /** The contract's bid (what a paper sell would get now); null when the contract has no quote. */
  readonly mark: string | null;
  /** mark × qty × contract size − cost; null with no mark. */
  readonly unrealized: string | null;
  readonly settledAt: string | null;
  readonly settleMark: string | null;
  readonly paper: true;
}

/** What a placed paper option order did: filled at the quote, or rests and why. */
export type PaperOptionOutcome =
  { readonly kind: 'filled'; readonly price: Amount } | { readonly kind: 'resting'; readonly reason: 'no_quote' | 'not_marketable' };

const AccountRow = z.object({ asset: z.string(), start_balance: z.string(), cash: z.string() });
const AccountViewRow = AccountRow.extend({ held: z.string() });
const ExistsRow = z.object({ id: z.string() });
const SumRow = z.object({ total: z.string() });
const HeldRow = z.object({ qty: z.string(), offered: z.string() });
const PositionRow = z.object({ qty: z.string(), cost: z.string(), realized: z.string() });
const PositionListRow = z.object({
  market_id: z.string(),
  symbol: z.string(),
  base_asset: z.string(),
  option_type: z.enum(['call', 'put']),
  option_strike: z.string(),
  option_expiry_at: z.date(),
  contract_size: z.string(),
  qty: z.string(),
  cost: z.string(),
  realized: z.string(),
  settle_mark: z.string().nullable(),
  settled_at: z.date().nullable(),
});
const DueRow = z.object({ user_id: z.string(), market_id: z.string(), base_asset: z.string(), option_expiry_at: z.date() });
const SettleRow = PositionRow.extend({ option_type: z.enum(['call', 'put']), option_strike: z.string(), contract_size: z.string() });
const IdRow = z.object({ id: z.string() });
const WaitRow = z.object({ order_id: z.string(), wait_reason: z.enum(['no_quote', 'not_marketable']).nullable() });

interface Terms {
  readonly asset: string;
  readonly contractSize: Amount;
  readonly underlying: string;
  readonly type: 'call' | 'put';
  readonly strike: Amount;
  readonly expiryAt: Date;
}

/** One paper option order, as `place` takes it. */
export interface PaperOptionPlace {
  readonly orderId: string;
  readonly userId: string;
  readonly market: Market;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly qty: Amount;
  readonly tif: TimeInForce;
  /** The service's clock, read under the account's lock: a contract at or past its expiry takes no new paper order. */
  readonly now: () => Date;
  /** Writes the order's `trade.orders` row in the place's transaction; false when it was already there. */
  readonly insertOrder: (tx: TransactionSql) => Promise<boolean>;
}

/** A paper option contract's terms, or a refusal by name: a half-listed contract never takes a paper order. */
function paperOptionTerms(market: Market): Terms {
  if (!market.paper || market.kind !== 'options' || !market.option || market.contractSize == null || market.contractSize <= 0n) {
    throw new TradeError(`${market.symbol} is not a complete paper option contract`, PAPER_OPTION_TERMS_INCOMPLETE);
  }
  return {
    asset: market.quoteAsset,
    contractSize: market.contractSize,
    underlying: market.baseAsset,
    type: market.option.type,
    strike: market.option.strike,
    expiryAt: market.option.expiryAt,
  };
}

/** The cost of `qty` contracts at `price`: price × qty × contract size, rounded up so a hold never falls short. */
function paperOptionCost(price: Amount, qty: Amount, contractSize: Amount): Amount {
  return mul(mul(price, qty, 'ceil'), contractSize, 'ceil');
}

/** What one contract pays at expiry against `mark`: a call max(0, mark − strike), a put max(0, strike − mark). */
export function intrinsicValue(type: 'call' | 'put', strike: Amount, mark: Amount): Amount {
  const v = type === 'call' ? sub(mark, strike) : sub(strike, mark);
  return v > 0n ? v : 0n;
}

/** Whether a paper order fills now, against the contract's own quote: a buy at or above the ask, a sell at or below the bid. */
export function paperOptionMatch(side: 'buy' | 'sell', price: Amount, quote: PaperQuote | undefined): PaperOptionOutcome {
  const facing = side === 'buy' ? quote?.ask : quote?.bid;
  if (facing == null) return { kind: 'resting', reason: 'no_quote' };
  if (side === 'buy') {
    const ask = parseAmount(facing);
    return price >= ask ? { kind: 'filled', price: ask } : { kind: 'resting', reason: 'not_marketable' };
  }
  const bid = parseAmount(facing);
  return price <= bid ? { kind: 'filled', price: bid } : { kind: 'resting', reason: 'not_marketable' };
}

/** A paper order is recorded open and closes filled, cancelled or expired: only these hold. */
const OPEN_STATUSES = ['pending', 'open'];

function assertSameAsset(symbol: string, asset: string, accountAsset: string): void {
  if (asset === accountAsset) return;
  throw new TradeError(`${symbol} is priced in ${asset}; the paper options balance is in ${accountAsset}`, PAPER_OPTION_ASSET_MISMATCH);
}

export class PaperOptionsBook {
  constructor(
    private readonly sql: Sql,
    private readonly config: PaperOptionsConfig,
  ) {}

  /**
   * The contract's quote as the chain shows it: the outside market's own when it lists the contract (no TEST figure
   * then, even where its bid or ask is blank), else the contract's TEST figure.
   */
  private async quoteOf(symbol: string, terms: OptionContractTerms): Promise<PaperQuote | undefined> {
    const read = this.config.outside ? await this.config.outside.quote(terms) : null;
    if (read?.kind === 'quoted') return { bid: read.quote.bid, ask: read.quote.ask };
    return this.config.quotes.get(symbol);
  }

  private requireStart(): Amount {
    if (this.config.startBalance === null) {
      throw new TradeError(
        'paper options have no starting balance: TRADE_PAPER_OPTIONS_START_BALANCE is not set',
        PAPER_OPTIONS_BALANCE_UNSET,
      );
    }
    return this.config.startBalance;
  }

  /** Opens the account at the starting amount the first time it is used; an open account is left as it is. */
  private async ensureAccount(db: Queryable, userId: string, asset: string): Promise<void> {
    const start = formatAmount(this.requireStart());
    await db`
      INSERT INTO trade.paper_option_accounts (user_id, asset, start_balance, cash)
      VALUES (${userId}, ${asset}, ${start}::numeric, ${start}::numeric)
      ON CONFLICT (user_id) DO NOTHING
    `;
  }

  private async heldBy(db: Queryable, userId: string): Promise<Amount> {
    const [row] = SumRow.array().parse(
      await db`
        SELECT COALESCE(SUM(p.hold), 0)::text AS total
          FROM trade.paper_option_orders p
          JOIN trade.orders o ON o.id = p.order_id
         WHERE p.user_id = ${userId} AND p.filled_at IS NULL AND o.status::text = ANY(${OPEN_STATUSES})
      `,
    );
    return parseAmount(row?.total ?? '0');
  }

  /** The account's paper figures. The paper contracts all settle in one quote asset (USDC on the test stacks). */
  async account(userId: string): Promise<PaperOptionsAccount> {
    await this.ensureAccount(this.sql, userId, PAPER_OPTIONS_ASSET);
    // Cash and the open orders' holds in one statement, so one snapshot: a fill and a cancel between two reads never
    // show buying power that never existed.
    const [row] = AccountViewRow.array().parse(
      await this.sql`
        SELECT a.asset, a.start_balance::text AS start_balance, a.cash::text AS cash,
               (SELECT COALESCE(SUM(p.hold), 0) FROM trade.paper_option_orders p JOIN trade.orders o ON o.id = p.order_id
                 WHERE p.user_id = a.user_id AND p.filled_at IS NULL AND o.status::text = ANY(${OPEN_STATUSES}))::text AS held
          FROM trade.paper_option_accounts a WHERE a.user_id = ${userId}
      `,
    );
    if (!row) throw new TradeError('paper options account vanished', PAPER_OPTIONS_BALANCE_UNSET);
    const held = parseAmount(row.held);
    const cash = parseAmount(row.cash);
    return {
      asset: row.asset,
      startBalance: formatAmount(parseAmount(row.start_balance)),
      cash: formatAmount(cash),
      held: formatAmount(held),
      buyingPower: formatAmount(sub(cash, held)),
      paper: true,
    };
  }

  /**
   * Places one paper option order in one transaction under the account's row lock: `insertOrder` writes the order row,
   * then its hold is taken, refused by name when it is above buying power (or, for a sell, above the contracts held
   * and not already offered), and it fills at once against the contract's quote when it is marketable.
   */
  async place(input: PaperOptionPlace): Promise<PaperOptionOutcome | null> {
    const terms = paperOptionTerms(input.market);
    if (!PAPER_OPTION_TIFS.includes(input.tif)) {
      throw new TradeError(`a paper option order takes GTC, IOC, FOK or post-only, not ${input.tif}`, 'trade.invalid_tif');
    }
    // Refused before the account exists, so a contract in another asset never opens the balance in that asset.
    if (terms.asset !== PAPER_OPTIONS_ASSET) assertSameAsset(input.market.symbol, terms.asset, PAPER_OPTIONS_ASSET);
    await this.ensureAccount(this.sql, input.userId, PAPER_OPTIONS_ASSET);
    const cost = paperOptionCost(input.price, input.qty, terms.contractSize);
    const quote = await this.quoteOf(input.market.symbol, {
      underlying: terms.underlying,
      expiry: terms.expiryAt,
      strike: formatAmount(terms.strike),
      type: terms.type,
    });
    const match = paperOptionMatch(input.side, input.price, quote);
    return claimRow(this.sql, {
      lock: (tx) => tx`
        SELECT asset, start_balance::text AS start_balance, cash::text AS cash
          FROM trade.paper_option_accounts WHERE user_id = ${input.userId} FOR UPDATE
      `,
      decide: async (rows, tx) => {
        const [account] = AccountRow.array().parse(rows);
        if (!account) throw new TradeError('paper options account vanished', PAPER_OPTIONS_BALANCE_UNSET);
        // The order's identity first, under the lock: a retry of a placed order is that order, whatever cash is left.
        if (ExistsRow.array().parse(await tx`SELECT id::text AS id FROM trade.orders WHERE id = ${input.orderId}`).length > 0) return null;
        this.assertOrderable(input, { terms, accountAsset: account.asset, match });
        const cash = parseAmount(account.cash);
        if (input.side === 'buy') await this.assertBuyingPower(tx, input, { cost, cash, asset: terms.asset });
        else await this.assertHeldToSell(tx, input);
        if (!(await input.insertOrder(tx))) return null;
        await tx`
          INSERT INTO trade.paper_option_orders (order_id, user_id, market_id, side, price, qty, hold, wait_reason)
          VALUES (${input.orderId}, ${input.userId}, ${input.market.id}, ${input.side}, ${formatAmount(input.price)}::numeric,
                  ${formatAmount(input.qty)}::numeric, ${formatAmount(input.side === 'buy' ? cost : 0n)}::numeric,
                  ${match.kind === 'resting' ? match.reason : null})
        `;
        if (match.kind === 'filled') await this.fill(tx, { ...input, terms, cash, price: match.price });
        return match;
      },
    });
  }

  /** Refusals that need no figures: a contract past expiry, another quote asset, a time-in-force the quote can't meet. */
  private assertOrderable(
    input: PaperOptionPlace,
    { terms, accountAsset, match }: { readonly terms: Terms; readonly accountAsset: string; readonly match: PaperOptionOutcome },
  ): void {
    if (terms.expiryAt.getTime() <= input.now().getTime()) {
      throw new TradeError(
        `${input.market.symbol} expired at ${terms.expiryAt.toISOString()} and takes no new paper order`,
        PAPER_OPTION_EXPIRED,
      );
    }
    assertSameAsset(input.market.symbol, terms.asset, accountAsset);
    if (match.kind === 'resting' && (input.tif === 'IOC' || input.tif === 'FOK')) {
      throw new TradeError(
        `this ${input.tif} paper order would not fill now (${match.reason === 'no_quote' ? 'the contract has no quote' : 'its price does not reach the quote'}); nothing was placed`,
        PAPER_OPTION_NOT_MARKETABLE,
        { reason: match.reason },
      );
    }
    if (match.kind === 'filled' && input.tif === 'PO') {
      throw new TradeError('this post-only paper order would fill at once against the quote; nothing was placed', PAPER_OPTION_POST_ONLY);
    }
  }

  private async assertBuyingPower(
    tx: TransactionSql,
    input: PaperOptionPlace,
    { cost, cash, asset }: { readonly cost: Amount; readonly cash: Amount; readonly asset: string },
  ): Promise<void> {
    const power = sub(cash, await this.heldBy(tx, input.userId));
    if (cost <= power) return;
    throw new TradeError(
      `not enough buying power: this paper order costs ${formatAmount(cost)} ${asset} and the paper buying power is ${formatAmount(power)} ${asset}`,
      PAPER_OPTIONS_BUYING_POWER,
      { cost: formatAmount(cost), buyingPower: formatAmount(power), asset },
    );
  }

  private async assertHeldToSell(tx: TransactionSql, input: PaperOptionPlace): Promise<void> {
    const [held] = HeldRow.array().parse(
      await tx`
        SELECT COALESCE((SELECT qty FROM trade.paper_option_positions
                          WHERE user_id = ${input.userId} AND market_id = ${input.market.id}), 0)::text AS qty,
               (SELECT COALESCE(SUM(p.qty), 0) FROM trade.paper_option_orders p JOIN trade.orders o ON o.id = p.order_id
                 WHERE p.user_id = ${input.userId} AND p.market_id = ${input.market.id} AND p.side = 'sell'
                   AND p.filled_at IS NULL AND o.status::text = ANY(${OPEN_STATUSES}))::text AS offered
      `,
    );
    const free = sub(parseAmount(held?.qty ?? '0'), parseAmount(held?.offered ?? '0'));
    if (input.qty <= free) return;
    throw new TradeError(
      `a paper sell only closes contracts held: ${formatAmount(free)} of ${input.market.symbol} are free to sell`,
      PAPER_OPTION_NO_POSITION,
      { free: formatAmount(free) },
    );
  }

  /** Books a fill under the account's lock: the order row, the paper cash, the position. */
  private async fill(
    tx: TransactionSql,
    f: PaperOptionPlace & { readonly terms: Terms; readonly cash: Amount; readonly price: Amount },
  ): Promise<void> {
    const value = paperOptionCost(f.price, f.qty, f.terms.contractSize);
    await tx`
      UPDATE trade.orders
         SET status = ${spotOrderMove(CLOSE_EVENT.filled, ['open'])}, filled_qty = qty, updated_at = now()
       WHERE id = ${f.orderId}
    `;
    await tx`UPDATE trade.paper_option_orders SET fill_price = ${formatAmount(f.price)}::numeric, filled_at = now() WHERE order_id = ${f.orderId}`;
    const [pos] = PositionRow.array().parse(
      await tx`
        SELECT qty::text AS qty, cost::text AS cost, realized::text AS realized FROM trade.paper_option_positions
         WHERE user_id = ${f.userId} AND market_id = ${f.market.id} FOR UPDATE
      `,
    );
    const qty = parseAmount(pos?.qty ?? '0');
    const costHeld = parseAmount(pos?.cost ?? '0');
    const realized = parseAmount(pos?.realized ?? '0');
    // A sell takes the cost of the contracts it closes out at the position's average: cost × sold / held, rounded down
    // so what stays is never short.
    const leaving = f.side === 'buy' ? 0n : qty === f.qty ? costHeld : (costHeld * f.qty) / qty;
    const next =
      f.side === 'buy'
        ? { qty: add(qty, f.qty), cost: add(costHeld, value), realized, cash: sub(f.cash, value) }
        : { qty: sub(qty, f.qty), cost: sub(costHeld, leaving), realized: add(realized, sub(value, leaving)), cash: add(f.cash, value) };
    await tx`
      INSERT INTO trade.paper_option_positions (user_id, market_id, qty, cost, realized)
      VALUES (${f.userId}, ${f.market.id}, ${formatAmount(next.qty)}::numeric, ${formatAmount(next.cost)}::numeric,
              ${formatAmount(next.realized)}::numeric)
      ON CONFLICT (user_id, market_id) DO UPDATE
         SET qty = EXCLUDED.qty, cost = EXCLUDED.cost, realized = EXCLUDED.realized,
             -- A buy reopens a settled row, so its expiry settles it again; a settled row has nothing to sell.
             settled_at = CASE WHEN EXCLUDED.qty > 0 THEN NULL ELSE trade.paper_option_positions.settled_at END,
             settle_mark = CASE WHEN EXCLUDED.qty > 0 THEN NULL ELSE trade.paper_option_positions.settle_mark END,
             updated_at = now()
    `;
    await tx`UPDATE trade.paper_option_accounts SET cash = ${formatAmount(next.cash)}::numeric, updated_at = now() WHERE user_id = ${f.userId}`;
  }

  /** The account's paper option positions, open and settled, each marked at its contract's bid. */
  async positions(userId: string): Promise<PaperOptionPosition[]> {
    this.requireStart();
    const rows = PositionListRow.array().parse(
      await this.sql`
        SELECT p.market_id::text AS market_id, m.symbol, m.base_asset, m.option_type, m.option_strike::text AS option_strike,
               m.option_expiry_at, m.contract_size::text AS contract_size, p.qty::text AS qty, p.cost::text AS cost,
               p.realized::text AS realized, p.settle_mark::text AS settle_mark, p.settled_at
          FROM trade.paper_option_positions p
          JOIN trade.markets m ON m.id = p.market_id
         WHERE p.user_id = ${userId} AND (p.qty > 0 OR p.settled_at IS NOT NULL OR p.realized <> 0)
         ORDER BY m.option_expiry_at ASC, m.symbol ASC
      `,
    );
    const quotes = await Promise.all(
      rows.map((r) =>
        r.settled_at === null && parseAmount(r.qty) > 0n
          ? this.quoteOf(r.symbol, {
              underlying: r.base_asset,
              expiry: r.option_expiry_at,
              strike: formatAmount(parseAmount(r.option_strike)),
              type: r.option_type,
            })
          : undefined,
      ),
    );
    return rows.map((r, i) => {
      const qty = parseAmount(r.qty);
      const cost = parseAmount(r.cost);
      const size = parseAmount(r.contract_size);
      const bid = quotes[i]?.bid;
      const mark = bid == null ? null : parseAmount(bid);
      return {
        marketId: r.market_id,
        symbol: r.symbol,
        underlying: r.base_asset,
        type: r.option_type,
        strike: formatAmount(parseAmount(r.option_strike)),
        expiry: r.option_expiry_at.toISOString(),
        side: 'long' as const,
        qty: formatAmount(qty),
        contractSize: formatAmount(size),
        avgPrice: qty > 0n ? formatAmount(div(cost, mul(qty, size))) : '0',
        cost: formatAmount(cost),
        realized: formatAmount(parseAmount(r.realized)),
        mark: mark === null ? null : formatAmount(mark),
        unrealized: mark === null ? null : formatAmount(sub(mul(mul(mark, qty), size), cost)),
        settledAt: r.settled_at?.toISOString() ?? null,
        settleMark: r.settle_mark === null ? null : formatAmount(parseAmount(r.settle_mark)),
        paper: true as const,
      };
    });
  }

  /**
   * At expiry: every paper option order still open on an expired paper contract is closed as expired (its hold goes
   * with it), and every position held settles at intrinsic value against the underlying's mark at the expiry time. A
   * position whose mark is not known waits; nothing is invented. Idempotent: a settled position is never settled twice.
   */
  async settleExpired(now: Date): Promise<{ expiredOrders: number; settled: number; waiting: string[] }> {
    const expired = IdRow.array().parse(
      await this.sql`
        UPDATE trade.orders o
           SET status = ${spotOrderMove(CLOSE_EVENT.expired, ['open'])}, reject_code = COALESCE(reject_code, 'expired'), updated_at = now()
          FROM trade.paper_option_orders p, trade.markets m
         WHERE p.order_id = o.id AND m.id = p.market_id AND m.paper AND m.kind = 'options'
           AND m.option_expiry_at <= ${now} AND o.status = 'open' AND p.filled_at IS NULL
        RETURNING o.id::text AS id
      `,
    );
    const due = DueRow.array().parse(
      await this.sql`
        SELECT p.user_id::text AS user_id, p.market_id::text AS market_id, m.base_asset, m.option_expiry_at
          FROM trade.paper_option_positions p JOIN trade.markets m ON m.id = p.market_id
         WHERE p.settled_at IS NULL AND p.qty > 0 AND m.paper AND m.kind = 'options' AND m.option_expiry_at <= ${now}
      `,
    );
    let settled = 0;
    const waiting: string[] = [];
    for (const d of due) {
      const mark = await this.config.marks.markAt(d.base_asset, d.option_expiry_at);
      if (mark === null) {
        waiting.push(d.market_id);
        continue;
      }
      if (await this.settleOne(d.user_id, d.market_id, mark)) settled += 1;
    }
    return { expiredOrders: expired.length, settled, waiting };
  }

  private settleOne(userId: string, marketId: string, mark: Amount): Promise<boolean> {
    return claimRow(this.sql, {
      lock: (tx) =>
        tx`SELECT asset, start_balance::text AS start_balance, cash::text AS cash FROM trade.paper_option_accounts WHERE user_id = ${userId} FOR UPDATE`,
      decide: async (rows, tx) => {
        const [account] = AccountRow.array().parse(rows);
        if (!account) return false;
        const [pos] = SettleRow.array().parse(
          await tx`
            SELECT p.qty::text AS qty, p.cost::text AS cost, p.realized::text AS realized, m.option_type,
                   m.option_strike::text AS option_strike, m.contract_size::text AS contract_size
              FROM trade.paper_option_positions p JOIN trade.markets m ON m.id = p.market_id
             WHERE p.user_id = ${userId} AND p.market_id = ${marketId} AND p.settled_at IS NULL
               FOR UPDATE OF p
          `,
        );
        if (!pos) return false;
        const perContract = intrinsicValue(pos.option_type, parseAmount(pos.option_strike), mark);
        const payout = mul(mul(perContract, parseAmount(pos.qty), 'floor'), parseAmount(pos.contract_size), 'floor');
        const realized = add(parseAmount(pos.realized), sub(payout, parseAmount(pos.cost)));
        await tx`
          UPDATE trade.paper_option_positions
             SET qty = 0, cost = 0, realized = ${formatAmount(realized)}::numeric, settle_mark = ${formatAmount(mark)}::numeric,
                 settled_at = now(), updated_at = now()
           WHERE user_id = ${userId} AND market_id = ${marketId}
        `;
        const cash = formatAmount(add(parseAmount(account.cash), payout));
        await tx`UPDATE trade.paper_option_accounts SET cash = ${cash}::numeric, updated_at = now() WHERE user_id = ${userId}`;
        return true;
      },
    });
  }

  /** Why a resting paper option order has not filled, by order id. */
  async waitReasons(orderIds: readonly string[]): Promise<Map<string, 'no_quote' | 'not_marketable'>> {
    if (orderIds.length === 0) return new Map();
    const rows = WaitRow.array().parse(
      await this.sql`
        SELECT order_id::text AS order_id, wait_reason FROM trade.paper_option_orders WHERE order_id = ANY(${[...orderIds]}::uuid[])
      `,
    );
    const out = new Map<string, 'no_quote' | 'not_marketable'>();
    for (const r of rows) if (r.wait_reason !== null) out.set(r.order_id, r.wait_reason);
    return out;
  }
}
