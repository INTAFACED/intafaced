import type { Principal } from '@intafaced/auth';
import { add, compare, formatAmount, mul, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import type { Sql } from 'postgres';
import { CopyError } from './errors.js';
import { copyOwnerDay, type CopyOwnerDay } from './follow-rules.js';
import type { LeadVenueRead } from './lead-applications.js';

export interface LeadLimits {
  readonly dailyBuyCap: Amount | null;
  readonly pairHolding: ReadonlyMap<string, Amount> | null;
}

export function parseLeadDailyBuyCap(raw: string | undefined): Amount | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const amount = parsePositive(trimmed);
  if (!amount) throw new Error('TRADE_COPY_LEAD_DAILY_BUY_CAP must be a decimal above zero or blank');
  return amount;
}

export function parseLeadPairHolding(raw: string | undefined): ReadonlyMap<string, Amount> | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (cause) {
    throw new Error('TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS must be a JSON object of pair to decimal string, or blank', { cause });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS must be a JSON object of pair to decimal string, or blank');
  }
  const out = new Map<string, Amount>();
  for (const [pair, value] of Object.entries(parsed as Record<string, unknown>)) {
    const amount = typeof value === 'string' ? parsePositive(value.trim()) : null;
    if (!/^[A-Z0-9]+\/[A-Z0-9]+$/.test(pair) || !amount) {
      throw new Error(`TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS: ${pair} must be a pair like BTC/USDT with a decimal above zero`);
    }
    out.set(pair, amount);
  }
  return out;
}

function parsePositive(text: string): Amount | null {
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const amount = parseAmount(text);
  return compare(amount, parseAmount('0')) > 0 ? amount : null;
}

export type NotLeadReason = 'iceberg' | 'switched_off';

export interface LeadOrderAsk {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount | null;
  readonly amount: Amount;
  readonly iceberg: boolean;
  readonly lead: boolean;
}

export interface LeadOrderDecision {
  readonly lead: boolean;
  readonly reason: NotLeadReason | null;
}

export interface LeadTradingDeps {
  readonly sql: Sql;
  readonly now: () => Date;
  readonly listing: (userId: string) => Promise<{ readonly state: string; readonly assets: readonly string[] } | null>;
  readonly minVenueUsdc: Amount | null;
  readonly venueUsdc: (userId: string) => Promise<LeadVenueRead>;
  readonly limits: LeadLimits;
  readonly ownerDay: CopyOwnerDay;
}

const ONGOING = ['pending', 'open'] as const;

export class LeadTrading {
  constructor(private readonly deps: LeadTradingDeps) {}

  async decide(principal: Principal, ask: LeadOrderAsk): Promise<LeadOrderDecision | null> {
    const listing = await this.deps.listing(principal.userId);
    if (listing?.state !== 'listed') {
      if (!ask.lead) return null;
      throw new CopyError('Only an approved lead places a lead trade. This account is not listed as a lead.', 'trade.copy_lead_not_listed');
    }
    if (ask.iceberg) return { lead: false, reason: 'iceberg' };
    if (!ask.lead) return { lead: false, reason: 'switched_off' };

    if (listing.assets.length === 0) {
      throw new CopyError(
        'The platform has not set the instruments you may lead, so the leading instrument list is empty and a lead trade can’t be placed.',
        'trade.copy_leader_instruments_not_set',
      );
    }
    if (!listing.assets.includes(ask.symbol)) {
      throw new CopyError(
        `${ask.symbol} is not on your leading instrument list (${listing.assets.join(', ')}).`,
        'trade.copy_lead_instrument_unlisted',
      );
    }
    if (ask.price === null) {
      throw new CopyError(
        'A lead trade needs a limit price, so it can be counted against your lead limits.',
        'trade.copy_lead_price_required',
      );
    }
    await this.refuseUnderEquity(principal.userId);

    const notional = mul(ask.price, ask.amount);
    const holding = this.deps.limits.pairHolding?.get(ask.symbol) ?? null;
    if (!holding) {
      throw new CopyError(
        `The platform has not set a holding limit for ${ask.symbol}, so it can’t be led.`,
        'trade.copy_pair_limit_not_set',
      );
    }
    if (ask.side === 'buy') {
      const held = await this.heldNotional(principal.userId, ask.symbol);
      if (compare(add(held, notional), holding) > 0) {
        throw new CopyError(
          `This buy would take your lead holding in ${ask.symbol} to ${formatAmount(add(held, notional))}, over the ${formatAmount(holding)} limit.`,
          'trade.copy_pair_holding_limit',
        );
      }
      const cap = this.deps.limits.dailyBuyCap;
      if (!cap) {
        throw new CopyError(
          'The platform has not set the lead daily buy cap, so a lead buy can’t be counted.',
          'trade.copy_leader_limit_not_set',
        );
      }
      const day = copyOwnerDay(this.deps.ownerDay, this.deps.now());
      const bought = await this.boughtSince(principal.userId, day.start);
      if (compare(add(bought, notional), cap) > 0) {
        throw new CopyError(
          `Your lead buys today would reach ${formatAmount(add(bought, notional))}, over the daily buy cap of ${formatAmount(cap)}. It resets at ${day.next.toISOString()}.`,
          'trade.copy_daily_buy_cap',
        );
      }
    }
    return { lead: true, reason: null };
  }

  async record(principal: Principal, ask: LeadOrderAsk, decision: LeadOrderDecision): Promise<void> {
    const value = formatAmount(ask.price === null ? ask.amount : mul(ask.price, ask.amount));
    await this.deps.sql`
      INSERT INTO trade.copy_lead_orders (order_id, leader_user_id, symbol, side, notional, lead, not_lead_reason, created_at)
      VALUES (${ask.orderId}, ${principal.userId}, ${ask.symbol}, ${ask.side}, ${value}, ${decision.lead}, ${decision.reason},
              ${this.deps.now().toISOString()})
      ON CONFLICT (order_id) DO NOTHING`;
  }

  async isNotLeadFill(fillId: string): Promise<boolean> {
    const [row] = await this.deps.sql<Array<{ lead: boolean }>>`
      SELECT l.lead FROM trade.fills f INNER JOIN trade.copy_lead_orders l ON l.order_id = f.order_id
       WHERE f.id = ${fillId} LIMIT 1`;
    return row?.lead === false;
  }

  private async refuseUnderEquity(userId: string): Promise<void> {
    const min = this.deps.minVenueUsdc;
    if (min === null) {
      throw new CopyError(
        'The lead equity minimum is not set by the platform, so a lead trade can’t be placed.',
        'trade.copy_leader_limit_not_set',
      );
    }
    let read: LeadVenueRead;
    try {
      read = await this.deps.venueUsdc(userId);
    } catch {
      throw new CopyError(
        'Your venue account could not be read, so your lead equity can’t be checked.',
        'trade.copy_lead_venue_unreadable',
      );
    }
    if (read.state !== 'read') {
      throw new CopyError('Connect the wallet whose venue account you lead from.', 'trade.copy_lead_venue_account_missing');
    }
    if (compare(read.usdc, min) < 0) {
      throw new CopyError(
        `Your venue account holds ${formatAmount(read.usdc)} USDC, under the lead equity minimum of ${formatAmount(min)} USDC.`,
        'trade.copy_leader_equity_below_min',
      );
    }
  }

  private async heldNotional(userId: string, symbol: string): Promise<Amount> {
    const [row] = await this.deps.sql<Array<{ buys: string | null; sells: string | null }>>`
      SELECT round(sum(CASE WHEN o.status::text IN ${this.deps.sql([...ONGOING])} THEN o.price * o.qty ELSE o.price * o.filled_qty END)
               FILTER (WHERE l.side = 'buy'), 18)::text AS buys,
             round(sum(o.price * o.filled_qty) FILTER (WHERE l.side = 'sell'), 18)::text AS sells
        FROM trade.copy_lead_orders l INNER JOIN trade.orders o ON o.id = l.order_id
       WHERE l.leader_user_id = ${userId} AND l.symbol = ${symbol} AND l.lead`;
    const held = sub(parseAmount(row?.buys ?? '0'), parseAmount(row?.sells ?? '0'));
    return compare(held, parseAmount('0')) > 0 ? held : parseAmount('0');
  }

  private async boughtSince(userId: string, start: Date): Promise<Amount> {
    const [row] = await this.deps.sql<Array<{ bought: string | null }>>`
      SELECT round(sum(CASE WHEN o.status::text IN ${this.deps.sql([...ONGOING])} THEN o.price * o.qty ELSE o.price * o.filled_qty END), 18)::text AS bought
        FROM trade.copy_lead_orders l INNER JOIN trade.orders o ON o.id = l.order_id
       WHERE l.leader_user_id = ${userId} AND l.lead AND l.side = 'buy' AND l.created_at >= ${start.toISOString()}`;
    return parseAmount(row?.bought ?? '0');
  }
}
