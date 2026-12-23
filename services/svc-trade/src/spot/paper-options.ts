import { claimRow, type Queryable } from '@intafaced/db';
import { add, div, formatAmount, mul, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { CLOSE_EVENT, spotOrderMove } from './order-status.js';
import type { OptionContractTerms, OptionQuoteSource } from './options-outside-quotes.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import { TradeError } from './types.js';

const PAPER_OPTIONS_BALANCE_UNSET = 'trade.paper_options_balance_unset' as const;
const PAPER_OPTIONS_ASSET = 'USDC';

export interface PaperOptionMarkSource {
  markAt(underlying: string, at: Date): Promise<Amount | null>;
}

export const NO_PAPER_OPTION_MARKS: PaperOptionMarkSource = { markAt: async () => null };

const decimalText = z.string().regex(/^\d+(\.\d{1,18})?$/, 'an unsigned decimal string');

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
  readonly outside?: OptionQuoteSource | null;
  readonly marks: PaperOptionMarkSource;
}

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
  readonly mark: string | null;
  readonly unrealized: string | null;
  readonly settledAt: string | null;
  readonly settleMark: string | null;
  readonly paper: true;
}

const AccountRow = z.object({ asset: z.string(), start_balance: z.string(), cash: z.string() });
const AccountViewRow = AccountRow.extend({ held: z.string() });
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

function intrinsicValue(type: 'call' | 'put', strike: Amount, mark: Amount): Amount {
  const v = type === 'call' ? sub(mark, strike) : sub(strike, mark);
  return v > 0n ? v : 0n;
}

const OPEN_STATUSES = ['pending', 'open'];

export class PaperOptionsBook {
  constructor(
    private readonly sql: Sql,
    private readonly config: PaperOptionsConfig,
  ) {}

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

  private async ensureAccount(db: Queryable, userId: string, asset: string): Promise<void> {
    const start = formatAmount(this.requireStart());
    await db`
      INSERT INTO trade.paper_option_accounts (user_id, asset, start_balance, cash)
      VALUES (${userId}, ${asset}, ${start}::numeric, ${start}::numeric)
      ON CONFLICT (user_id) DO NOTHING
    `;
  }

  async account(userId: string): Promise<PaperOptionsAccount> {
    await this.ensureAccount(this.sql, userId, PAPER_OPTIONS_ASSET);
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
}
