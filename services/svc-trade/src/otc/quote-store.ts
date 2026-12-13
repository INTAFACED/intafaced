import type { Sql, TransactionSql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { OtcError } from './errors.js';
import { expireOtcQuote, type BoundOtcFill, type OtcQuote, type OtcSide } from './rfq.js';
import type { OtcCounterpartyMode } from './desk-law.js';

export type OtcQuoteLifecycle = 'open' | 'bound' | 'expired' | 'settled';

export type OtcStoredQuote =
  | { readonly lifecycle: 'open'; readonly quote: OtcQuote }
  | { readonly lifecycle: 'expired'; readonly quote: OtcQuote }
  | { readonly lifecycle: 'bound'; readonly quote: OtcQuote; readonly bound: BoundOtcFill }
  | { readonly lifecycle: 'settled'; readonly quote: OtcQuote; readonly bound: BoundOtcFill; readonly settledAt: string };

function refuseSecondAccept(rfqId: string): never {
  throw new OtcError(`Another quote of request ${rfqId} was already accepted`, 'trade.rfq_other_quote_accepted');
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export interface OtcQuoteStore {
  saveOpen(quote: OtcQuote): Promise<void>;
  saveOpenRequest(quotes: readonly OtcQuote[]): Promise<void>;
  listRfq(rfqId: string): Promise<OtcStoredQuote[]>;
  saveExpired(quote: OtcQuote): Promise<void>;
  saveBound(quote: OtcQuote, bound: BoundOtcFill): Promise<void>;
  saveSettled(quote: OtcQuote, bound: BoundOtcFill, settledAt: Date): Promise<void>;
  load(quoteId: string): Promise<OtcStoredQuote | null>;
}

export class MemoryOtcQuoteStore implements OtcQuoteStore {
  private readonly byId = new Map<string, OtcStoredQuote>();

  async saveOpen(quote: OtcQuote): Promise<void> {
    this.byId.set(quote.quoteId, { lifecycle: 'open', quote: { ...quote } });
  }

  async saveOpenRequest(quotes: readonly OtcQuote[]): Promise<void> {
    for (const quote of quotes) await this.saveOpen(quote);
  }

  async saveExpired(quote: OtcQuote): Promise<void> {
    const existing = this.byId.get(quote.quoteId);
    if (existing) expireOtcQuote(existing);
    this.byId.set(quote.quoteId, { lifecycle: 'expired', quote: { ...quote } });
  }

  async saveBound(quote: OtcQuote, bound: BoundOtcFill): Promise<void> {
    for (const other of this.byId.values()) {
      const taken = other.lifecycle === 'bound' || other.lifecycle === 'settled';
      if (taken && other.quote.rfqId === quote.rfqId && other.quote.quoteId !== quote.quoteId) refuseSecondAccept(quote.rfqId);
    }
    this.byId.set(quote.quoteId, { lifecycle: 'bound', quote: { ...quote }, bound: { ...bound } });
  }

  async saveSettled(quote: OtcQuote, bound: BoundOtcFill, settledAt: Date): Promise<void> {
    this.byId.set(quote.quoteId, { lifecycle: 'settled', quote: { ...quote }, bound: { ...bound }, settledAt: settledAt.toISOString() });
  }

  async load(quoteId: string): Promise<OtcStoredQuote | null> {
    return this.byId.get(quoteId) ?? null;
  }

  async listRfq(rfqId: string): Promise<OtcStoredQuote[]> {
    return [...this.byId.values()].filter((s) => s.quote.rfqId === rfqId).sort((a, b) => a.quote.rfqSeq - b.quote.rfqSeq);
  }
}

type QuoteRow = {
  quote_id: string;
  user_id: string;
  lifecycle: OtcQuoteLifecycle;
  side: OtcSide;
  base_asset: string;
  quote_asset: string;
  qty: string;
  mid_price: string;
  quoted_price: string;
  mid_notional: string;
  user_notional: string;
  spread_bps: number;
  spread_notional: string;
  counterparty: OtcCounterpartyMode;
  counterparty_id: string;
  created_at: Date | string;
  expires_at: Date | string;
  accepted_at: Date | string | null;
  fill_price: string | null;
  fill_notional: string | null;
  settled_at: Date | string | null;
  rfq_id: string | null;
  rfq_seq: number;
  maker_id: string | null;
  test: boolean;
};

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function rowToStored(row: QuoteRow): OtcStoredQuote {
  const createdAt = iso(row.created_at);
  const expiresAt = iso(row.expires_at);
  const quote: OtcQuote = {
    quoteId: row.quote_id,
    userId: row.user_id,
    side: row.side,
    baseAsset: row.base_asset,
    quoteAsset: row.quote_asset,
    qty: parseAmount(row.qty),
    midPrice: parseAmount(row.mid_price),
    quotedPrice: parseAmount(row.quoted_price),
    midNotional: parseAmount(row.mid_notional),
    userNotional: parseAmount(row.user_notional),
    spreadBps: Number(row.spread_bps),
    spreadNotional: parseAmount(row.spread_notional),
    counterparty: row.counterparty,
    counterpartyId: row.counterparty_id,
    createdAt,
    expiresAt,
    status: 'open',
    rfqId: row.rfq_id ?? row.quote_id,
    rfqSeq: Number(row.rfq_seq),
    makerId: row.maker_id,
    test: row.test === true,
  };
  if (row.lifecycle === 'open' || row.lifecycle === 'expired') return { lifecycle: row.lifecycle, quote };
  if (row.accepted_at == null || row.fill_price == null || row.fill_notional == null) return { lifecycle: 'open', quote };
  const acceptedAt = iso(row.accepted_at);
  const bound: BoundOtcFill = {
    quoteId: quote.quoteId,
    userId: quote.userId,
    side: quote.side,
    baseAsset: quote.baseAsset,
    quoteAsset: quote.quoteAsset,
    qty: quote.qty,
    fillPrice: parseAmount(row.fill_price),
    fillNotional: parseAmount(row.fill_notional),
    spreadBps: quote.spreadBps,
    counterparty: quote.counterparty,
    counterpartyId: quote.counterpartyId,
    acceptedAt,
  };
  if (row.lifecycle === 'settled' && row.settled_at != null) return { lifecycle: 'settled', quote, bound, settledAt: iso(row.settled_at) };
  return { lifecycle: 'bound', quote, bound };
}

export class SqlOtcQuoteStore implements OtcQuoteStore {
  constructor(private readonly sql: Sql) {}

  async saveOpen(quote: OtcQuote): Promise<void> {
    await this.upsert(quote, 'open');
  }

  async saveOpenRequest(quotes: readonly OtcQuote[]): Promise<void> {
    await this.sql.begin(async (tx) => {
      for (const quote of quotes) await this.upsert(quote, 'open', null, null, tx);
    });
  }

  async saveExpired(quote: OtcQuote): Promise<void> {
    const updated = await this.sql<{ quote_id: string }[]>`
      UPDATE otc_desk_quotes
      SET lifecycle = 'expired',
          accepted_at = NULL,
          fill_price = NULL,
          fill_notional = NULL,
          settled_at = NULL,
          updated_at = now()
      WHERE quote_id = ${quote.quoteId}
        AND lifecycle IN ('open', 'expired')
      RETURNING quote_id
    `;
    if (updated[0]) return;
    const existing = await this.load(quote.quoteId);
    if (existing) expireOtcQuote(existing);
    await this.upsert(quote, 'expired');
  }

  async saveBound(quote: OtcQuote, bound: BoundOtcFill): Promise<void> {
    try {
      await this.upsert(quote, 'bound', bound);
    } catch (err) {
      if (isUniqueViolation(err)) refuseSecondAccept(quote.rfqId);
      throw err;
    }
  }

  async saveSettled(quote: OtcQuote, bound: BoundOtcFill, settledAt: Date): Promise<void> {
    await this.upsert(quote, 'settled', bound, settledAt.toISOString());
  }

  async load(quoteId: string): Promise<OtcStoredQuote | null> {
    const rows = await this.select(this.sql`quote_id = ${quoteId}`);
    return rows[0] ?? null;
  }

  async listRfq(rfqId: string): Promise<OtcStoredQuote[]> {
    return this.select(this.sql`rfq_id = ${rfqId} OR (rfq_id IS NULL AND quote_id = ${rfqId})`);
  }

  private async select(where: ReturnType<Sql>): Promise<OtcStoredQuote[]> {
    const rows = await this.sql<QuoteRow[]>`
      SELECT
        quote_id, user_id, lifecycle, side, base_asset, quote_asset,
        qty::text, mid_price::text, quoted_price::text, mid_notional::text,
        user_notional::text, spread_bps, spread_notional::text,
        counterparty, counterparty_id, created_at, expires_at,
        accepted_at, fill_price::text, fill_notional::text, settled_at,
        rfq_id, rfq_seq, maker_id, test
      FROM otc_desk_quotes
      WHERE ${where}
      ORDER BY rfq_seq, quote_id
    `;
    return rows.map(rowToStored);
  }

  private async upsert(
    quote: OtcQuote,
    lifecycle: OtcQuoteLifecycle,
    bound: BoundOtcFill | null = null,
    settledAt: string | null = null,
    sql: Sql | TransactionSql = this.sql,
  ): Promise<void> {
    await sql`
      INSERT INTO otc_desk_quotes (
        quote_id, user_id, lifecycle, side, base_asset, quote_asset,
        qty, mid_price, quoted_price, mid_notional, user_notional,
        spread_bps, spread_notional, counterparty, counterparty_id,
        created_at, expires_at, accepted_at, fill_price, fill_notional, settled_at, updated_at,
        rfq_id, rfq_seq, maker_id, test
      ) VALUES (
        ${quote.quoteId},
        ${quote.userId},
        ${lifecycle},
        ${quote.side},
        ${quote.baseAsset},
        ${quote.quoteAsset},
        ${formatAmount(quote.qty)},
        ${formatAmount(quote.midPrice)},
        ${formatAmount(quote.quotedPrice)},
        ${formatAmount(quote.midNotional)},
        ${formatAmount(quote.userNotional)},
        ${quote.spreadBps},
        ${formatAmount(quote.spreadNotional)},
        ${quote.counterparty},
        ${quote.counterpartyId},
        ${quote.createdAt},
        ${quote.expiresAt},
        ${bound?.acceptedAt ?? null},
        ${bound ? formatAmount(bound.fillPrice) : null},
        ${bound ? formatAmount(bound.fillNotional) : null},
        ${settledAt},
        now(),
        ${quote.rfqId},
        ${quote.rfqSeq},
        ${quote.makerId},
        ${quote.test}
      )
      ON CONFLICT (quote_id) DO UPDATE SET
        lifecycle = EXCLUDED.lifecycle,
        accepted_at = EXCLUDED.accepted_at,
        fill_price = EXCLUDED.fill_price,
        fill_notional = EXCLUDED.fill_notional,
        settled_at = EXCLUDED.settled_at,
        updated_at = now()
    `;
  }
}
