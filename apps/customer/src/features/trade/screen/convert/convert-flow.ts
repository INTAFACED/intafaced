import { useCallback, useState } from 'react';
import type { RefusalCopy } from '../../../../data/types';
import {
  classifyRefusal,
  convertQuoteSchema,
  convertTradeSchema,
  isHiddenPath,
  refusalCopy,
  type ApiResult,
  type RefusalContext,
  type ToolApi,
} from '../buy/deps';
import { isNetworkFailure, plainRefusal } from '../buy/quote-flow';
import { refinedQty, steppedDownQty } from './convert-model';
import { dec, str } from '../buy/trade-math';
import { runGuarded, type BlockReason, type Pending } from '../buy/write-lock';
import { useEventListener, useInterval, useWhenSet } from '../../../../shared/outside';
import { keyOf } from '../../../../shared/resource-key';
import { useSettledRead } from '../../../../shared/settled-read';
import type { z } from 'zod';

export type Quote = z.infer<typeof convertQuoteSchema>;
export type Fill = z.infer<typeof convertTradeSchema>;

export interface QuoteRequest {
  symbol: string;
  side: 'buy' | 'sell';
  qty: string;
  typed: string;
  cap: string;
  spend: string | null;
  lot: string;
  pair: string;
}

export type QuoteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; quote: Quote; heldUntil: number }
  | { status: 'refused'; copy: RefusalCopy; kind: ReturnType<typeof classifyRefusal>; code: string | null }
  | { status: 'depth' }
  | { status: 'overCost' }
  | { status: 'error' };

const DEBOUNCE_MS = 400;
const MIN_HOLD_MS = 1_000;
const MAX_HOLD_MS = 60_000;

export function holdMs(quote: Pick<Quote, 'expiresAt' | 'source'>): number {
  const end = Date.parse(quote.expiresAt);
  const start = Date.parse(quote.source.asOf);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return 0;
  return Math.min(MAX_HOLD_MS, Math.max(0, end - start));
}

function matches(quote: Quote, request: QuoteRequest, qty: string): boolean {
  const asked = dec(qty);
  const got = dec(quote.requestedQty);
  return quote.symbol === request.symbol && quote.side === request.side && asked !== null && got !== null && asked === got;
}

function refusesQuoteQty(failure: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  if (/depth|minimum/i.test(failure.message)) return false;
  return failure.code === 'trade.convert_invalid_qty' || failure.code === 'BAD_REQUEST' || failure.code === 'trade.missing_qty';
}

const oldServers = new WeakSet<ToolApi>();

async function askSpend(tools: ToolApi, request: QuoteRequest, spend: string): Promise<ApiResult<Quote>> {
  const result = await tools.convertQuote({ symbol: request.symbol, side: 'buy', quoteQty: spend });
  if (!result.ok) return result;
  const paid = dec(result.data.inAmount);
  const cap = dec(spend);
  if (result.data.symbol !== request.symbol || result.data.side !== 'buy' || paid === null || cap === null)
    return { ok: false, reason: 'invalid_response', message: 'The quote does not match the request.' };
  if (paid > cap) return overCost();
  return result;
}

async function askOnce(tools: ToolApi, request: QuoteRequest, qty: string): Promise<ApiResult<Quote>> {
  const result = await tools.convertQuote({ symbol: request.symbol, side: request.side, qty });
  if (result.ok && !matches(result.data, request, qty))
    return { ok: false, reason: 'invalid_response', message: 'The quote does not match the request.' };
  return result;
}

const OVER_COST_CODE = 'screen.convert_over_cost';
const overCost = (): ApiResult<Quote> => ({ ok: false, reason: 'error', message: 'No quote fits the budget.', code: OVER_COST_CODE });

async function fetchQuote(tools: ToolApi, request: QuoteRequest): Promise<ApiResult<Quote>> {
  if (request.side === 'buy' && request.spend !== null && !oldServers.has(tools)) {
    const cap = dec(request.cap);
    const exact = cap !== null && cap > 0n ? str(cap) : null;
    if (exact !== null) {
      const answer = await askSpend(tools, request, exact);
      if (answer.ok || !refusesQuoteQty(answer)) return answer;
      if (answer.code === 'BAD_REQUEST') oldServers.add(tools);
    }
  }
  return fetchQuoteByLots(tools, request);
}

async function fetchQuoteByLots(tools: ToolApi, request: QuoteRequest): Promise<ApiResult<Quote>> {
  const first = await askOnce(tools, request, request.qty);
  if (!first.ok || request.side !== 'buy' || !first.data.fullyFilled) return first;
  const cap = dec(request.cap);
  if (cap === null) return overCost();
  let current = first.data;
  let qty = request.qty;
  for (let step = 0; step < 2 && (dec(current.inAmount) ?? cap + 1n) > cap; step += 1) {
    const next = steppedDownQty({ qty, spent: current.inAmount, cap: request.cap, lot: request.lot });
    if (next === null) return overCost();
    const result = await askOnce(tools, request, next);
    if (!result.ok || !result.data.fullyFilled) return result.ok ? overCost() : result;
    current = result.data;
    qty = next;
  }
  if ((dec(current.inAmount) ?? cap + 1n) > cap) return overCost();
  if (current !== first.data) return { ok: true, data: current };
  const up = refinedQty({ qty, spent: current.inAmount, typed: request.cap, lot: request.lot });
  if (up === null) return first;
  const second = await askOnce(tools, request, up);
  if (!second.ok || !second.data.fullyFilled) return first;
  const spent = dec(second.data.inAmount);
  return spent !== null && spent <= cap ? second : first;
}

function toState(result: ApiResult<Quote>, request: QuoteRequest, receivedAt: number): QuoteState {
  if (result.ok) {
    const hold = holdMs(result.data);
    if (!result.data.fullyFilled) return { status: 'depth' };
    return hold < MIN_HOLD_MS ? { status: 'error' } : { status: 'ready', quote: result.data, heldUntil: receivedAt + hold };
  }
  if (result.code === OVER_COST_CODE) return { status: 'overCost' };
  if (result.code === 'trade.convert_insufficient_depth' || /insufficient book depth/i.test(result.message)) return { status: 'depth' };
  if (isNetworkFailure(result) || result.reason === 'unreachable' || result.reason === 'uncertain') return { status: 'error' };
  return {
    status: 'refused',
    copy: convertRefusal(result, { pair: request.pair.replace('/', '-') }),
    kind: classifyRefusal(result.code ?? ''),
    code: result.code ?? null,
  };
}

export function useQuote(tools: ToolApi, request: QuoteRequest | null) {
  const [held, setHeld] = useState<{ key: string; state: QuoteState }>({ key: '', state: { status: 'idle' } });
  const [refreshKey, setRefreshKey] = useState(0);
  const key = request ? `${request.symbol}|${request.side}|${request.qty}|${request.typed}|${request.cap}|${request.spend ?? ''}` : '';
  const ask = `${keyOf(tools)}|${key}|${refreshKey}`;
  const [asked, setAsked] = useState<{ ask: string; request: QuoteRequest | null } | null>(null);
  if (asked?.ask !== ask) {
    setAsked({ ask, request });
    if (request)
      setHeld((previous) =>
        previous.key === key && previous.state.status === 'ready' && refreshKey > 0 ? previous : { key, state: { status: 'loading' } },
      );
  }
  const answer = useSettledRead(request ? ask : null, refreshKey > 0 ? 0 : DEBOUNCE_MS, async () => {
    const current = asked?.request ?? request;
    if (!current) return { key, state: { status: 'idle' } as QuoteState };
    let result: ApiResult<Quote>;
    try {
      result = await fetchQuote(tools, current);
    } catch {
      result = { ok: false, reason: 'unreachable', message: 'No answer.' };
    }
    return { key, state: toState(result, current, Date.now()) };
  });
  const answered = answer === 'loading' ? null : answer;
  useWhenSet(answered, setHeld);
  const state: QuoteState = !request
    ? { status: 'idle' }
    : answered
      ? answered.state
      : held.key === key
        ? held.state
        : { status: 'loading' };

  const heldUntil = state.status === 'ready' ? state.heldUntil : null;
  const [clock, setClock] = useState(() => ({ heldUntil, now: Date.now() }));
  if (clock.heldUntil !== heldUntil) setClock({ heldUntil, now: heldUntil === null ? clock.now : Date.now() });
  useInterval(() => setClock({ heldUntil, now: Date.now() }), heldUntil === null ? null : 250);
  const now = clock.now;

  const expired = heldUntil !== null && now >= heldUntil;
  const refresh = () => {
    if (expired && document.visibilityState === 'visible') setRefreshKey((value) => value + 1);
  };
  useWhenSet(expired ? heldUntil : null, refresh);
  useEventListener(document, 'visibilitychange', refresh);

  const secondsLeft = heldUntil === null ? null : Math.max(0, Math.ceil((heldUntil - now) / 1000));
  const retry = useCallback(() => setRefreshKey((value) => value + 1), []);
  return { state, secondsLeft, expired, retry };
}

export type AcceptOutcome =
  | { kind: 'blocked'; reason: BlockReason; pending?: Pending }
  | { kind: 'done'; fill: Fill }
  | { kind: 'refused'; copy: RefusalCopy; code: string | null }
  | { kind: 'uncertain'; clientConvertId: string };

export const newClientConvertId = () => `convert:${crypto.randomUUID()}`;

export interface AcceptRef {
  quoteId: string;
  symbol: string;
  inAsset: string | null;
  outAsset: string | null;
  cost: string | null;
}

export const refOf = (quote: Quote): AcceptRef => ({
  quoteId: quote.quoteId,
  symbol: quote.symbol,
  inAsset: quote.inAsset,
  outAsset: quote.outAsset,
  cost: quote.inAmount,
});

export async function acceptQuote(
  tools: ToolApi,
  userId: string | null,
  quote: AcceptRef,
  clientConvertId: string,
  context: { asset?: string; available?: string; availableRaw?: string | null },
  options: { recheck?: boolean } = {},
): Promise<AcceptOutcome> {
  const pending: Pending = { kind: 'convert', id: clientConvertId, symbol: quote.symbol, orderId: quote.quoteId, startedAt: Date.now() };
  const guarded = await runGuarded(
    userId,
    pending,
    () => tools.convertAccept(quote.quoteId, clientConvertId),
    (result) => (!result.ok && result.reason === 'uncertain') || (result.ok && !sameConversion(result.data, quote)),
    options,
  );
  if (guarded.kind === 'blocked') return { kind: 'blocked', reason: guarded.reason, pending: guarded.pending };
  if (guarded.kind === 'threw') return { kind: 'uncertain', clientConvertId };
  const result = guarded.value;
  if (result.ok) return sameConversion(result.data, quote) ? { kind: 'done', fill: result.data } : { kind: 'uncertain', clientConvertId };
  if (result.reason === 'uncertain') return { kind: 'uncertain', clientConvertId };
  const cost = dec(quote.cost);
  const have = dec(context.availableRaw);
  const customerShort = cost !== null && have !== null && cost > have;
  return { kind: 'refused', copy: convertRefusal(result, context, customerShort), code: result.code ?? null };
}

function convertRefusal(
  failure: Extract<ApiResult<unknown>, { ok: false }>,
  context: RefusalContext = {},
  customerShort = false,
): RefusalCopy {
  if (classifyRefusal(failure.code ?? '') !== 'insufficient') return plainRefusal(failure, context);
  if (customerShort) return refusalCopy('ledger.insufficient_funds', context);
  return refusalCopy('', { helpHref: isHiddenPath('/help') ? undefined : '/help' });
}

function sameConversion(fill: Fill, quote: AcceptRef): boolean {
  return (
    fill.quoteId === quote.quoteId &&
    fill.symbol === quote.symbol &&
    (quote.inAsset === null || fill.inAsset === quote.inAsset) &&
    (quote.outAsset === null || fill.outAsset === quote.outAsset)
  );
}
