import { div, formatAmount, mul, mulBps, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import type { OtcCounterpartyMode } from './desk-law.js';
import { OtcError, type OtcErrorCode } from './errors.js';
import type { OtcQuoteLifecycle } from './quote-store.js';

export type OtcSide = 'buy' | 'sell';

interface OtcTerms {
  readonly quoteId: string;
  readonly userId: string;
  readonly side: OtcSide;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly qty: Amount;
  readonly spreadBps: number;
  readonly counterparty: OtcCounterpartyMode;
  readonly counterpartyId: string;
}

interface OtcQuoteInput extends OtcTerms {
  readonly midPrice: Amount;
  readonly now: Date;
  readonly quoteTtlMs: number;
  readonly rfqId?: string;
  readonly rfqSeq?: number;
  readonly makerId?: string | null;
  readonly test?: boolean;
}

export interface OtcQuote extends OtcTerms {
  readonly midPrice: Amount;
  readonly quotedPrice: Amount;
  readonly midNotional: Amount;
  readonly userNotional: Amount;
  readonly spreadNotional: Amount;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly status: 'open';
  readonly rfqId: string;
  readonly rfqSeq: number;
  readonly makerId: string | null;
  readonly test: boolean;
}

export interface BoundOtcFill extends OtcTerms {
  readonly fillPrice: Amount;
  readonly fillNotional: Amount;
  readonly acceptedAt: string;
}

export function buildOtcQuote(input: OtcQuoteInput): OtcQuote {
  if (input.qty <= 0n) throw new OtcError('OTC quantity must be strictly positive', 'trade.otc_invalid_qty');
  if (input.midPrice <= 0n) {
    throw new OtcError('OTC mid price must be strictly positive — refuse rather than invent', 'trade.otc_no_reference_price');
  }
  if (input.spreadBps < 0 || input.spreadBps > 5000) throw new OtcError('OTC spread bps out of range', 'trade.otc_bad_spread');
  if (!input.counterpartyId.trim()) {
    throw new OtcError('OTC counterparty id is required for disclosure', 'trade.otc_no_reference_price');
  }
  const midNotional = mul(input.midPrice, input.qty, 'floor');
  const spreadNotional = mulBps(midNotional, input.spreadBps, 'ceil');
  const userNotional =
    input.side === 'buy' ? midNotional + spreadNotional : midNotional > spreadNotional ? sub(midNotional, spreadNotional) : 0n;
  if (userNotional <= 0n) throw new OtcError('OTC spread consumes the entire notional', 'trade.otc_bad_spread');
  return {
    quoteId: input.quoteId,
    userId: input.userId,
    side: input.side,
    baseAsset: input.baseAsset,
    quoteAsset: input.quoteAsset,
    qty: input.qty,
    midPrice: input.midPrice,
    quotedPrice: div(userNotional, input.qty, input.side === 'buy' ? 'ceil' : 'floor'),
    midNotional,
    userNotional,
    spreadBps: input.spreadBps,
    spreadNotional,
    counterparty: input.counterparty,
    counterpartyId: input.counterpartyId.trim(),
    createdAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + input.quoteTtlMs).toISOString(),
    status: 'open',
    rfqId: input.rfqId ?? input.quoteId,
    rfqSeq: input.rfqSeq ?? 1,
    makerId: input.makerId ?? null,
    test: input.test === true,
  };
}

export function acceptOtcQuote(input: { quote: OtcQuote; now: Date; assertedPrice?: Amount | null }): BoundOtcFill {
  const { quote, now } = input;
  const expiresAt = Date.parse(quote.expiresAt);
  if (!Number.isFinite(expiresAt) || now.getTime() > expiresAt) {
    throw new OtcError('OTC quote expired — refuse rather than requote', 'trade.otc_quote_expired');
  }
  if (input.assertedPrice != null && input.assertedPrice !== quote.quotedPrice) {
    throw new OtcError('Last look is not permitted — accept must honour the quoted price', 'trade.otc_last_look_forbidden');
  }
  return {
    quoteId: quote.quoteId,
    userId: quote.userId,
    side: quote.side,
    baseAsset: quote.baseAsset,
    quoteAsset: quote.quoteAsset,
    qty: quote.qty,
    fillPrice: quote.quotedPrice,
    fillNotional: quote.userNotional,
    spreadBps: quote.spreadBps,
    counterparty: quote.counterparty,
    counterpartyId: quote.counterpartyId,
    acceptedAt: now.toISOString(),
  };
}

export function presentOtcQuote(q: OtcQuote) {
  return {
    quoteId: q.quoteId,
    side: q.side,
    baseAsset: q.baseAsset,
    quoteAsset: q.quoteAsset,
    qty: formatAmount(q.qty),
    midPrice: formatAmount(q.midPrice),
    quotedPrice: formatAmount(q.quotedPrice),
    midNotional: formatAmount(q.midNotional),
    userNotional: formatAmount(q.userNotional),
    spreadBps: q.spreadBps,
    spreadNotional: formatAmount(q.spreadNotional),
    counterparty: q.counterparty,
    counterpartyId: q.counterpartyId,
    createdAt: q.createdAt,
    expiresAt: q.expiresAt,
    status: q.status,
    rfqId: q.rfqId,
    rfqSeq: q.rfqSeq,
    makerId: q.makerId,
    test: q.test,
  };
}

export function rankRfqQuotes<T extends Pick<OtcQuote, 'side' | 'quotedPrice' | 'rfqSeq'>>(quotes: readonly T[]): T[] {
  return [...quotes].sort((a, b) => {
    if (a.quotedPrice === b.quotedPrice) return a.rfqSeq - b.rfqSeq;
    const lower = a.quotedPrice < b.quotedPrice ? -1 : 1;
    return a.side === 'buy' ? lower : -lower;
  });
}

export function presentBoundOtcFill(f: BoundOtcFill) {
  return {
    quoteId: f.quoteId,
    side: f.side,
    baseAsset: f.baseAsset,
    quoteAsset: f.quoteAsset,
    qty: formatAmount(f.qty),
    fillPrice: formatAmount(f.fillPrice),
    fillNotional: formatAmount(f.fillNotional),
    spreadBps: f.spreadBps,
    counterparty: f.counterparty,
    counterpartyId: f.counterpartyId,
    acceptedAt: f.acceptedAt,
  };
}

function positiveAmount(
  raw: string | null | undefined,
  blank: [string, OtcErrorCode],
  invalid: string,
  notPositive: string,
  code: OtcErrorCode,
) {
  const s = (raw ?? '').trim();
  if (!s) throw new OtcError(blank[0], blank[1]);
  let value: Amount;
  try {
    value = parseAmount(s);
  } catch {
    throw new OtcError(invalid, code);
  }
  if (value <= 0n) throw new OtcError(notPositive, code);
  return value;
}

export function parseRequiredOtcSize(raw: string | null | undefined): Amount {
  const blank: [string, OtcErrorCode] = ['Professional RFQ size is required — refuse rather than invent', 'trade.rfq_missing_size'];
  return positiveAmount(
    raw,
    blank,
    'Professional RFQ size is not a valid decimal string',
    'OTC quantity must be strictly positive',
    'trade.otc_invalid_qty',
  );
}

export function parseOtcMidPrice(raw: string | null | undefined): Amount {
  const blank: [string, OtcErrorCode] = ['OTC mid price required — refuse rather than invent', 'trade.otc_no_reference_price'];
  return positiveAmount(
    raw,
    blank,
    'OTC mid price is not a valid amount',
    'OTC mid price must be strictly positive',
    'trade.otc_invalid_price',
  );
}

export function expireOtcQuote(input: { lifecycle: OtcQuoteLifecycle }): OtcQuoteLifecycle {
  if (input.lifecycle === 'bound' || input.lifecycle === 'settled') {
    throw new OtcError(
      'A bound professional RFQ cannot expire — that would unwind a firm accept into a book fill',
      'trade.rfq_already_bound',
    );
  }
  return 'expired';
}

export function presentFirmRfq(
  q: OtcQuote,
  extras: {
    lifecycle: OtcQuoteLifecycle;
    acceptedAt?: string | null;
    fillPrice?: Amount | null;
    settleBy?: string | null;
    settleWindowMs?: number | null;
  },
) {
  return {
    ...presentOtcQuote(q),
    lifecycle: extras.lifecycle,
    acceptedAt: extras.acceptedAt ?? null,
    fillPrice: extras.fillPrice == null ? null : formatAmount(extras.fillPrice),
    settleBy: extras.settleBy ?? null,
    settleWindowMs: extras.settleWindowMs ?? null,
    bookFill: false as const,
    midInvented: false as const,
  };
}
