import { useState } from 'react';
import type { Trade } from '@intafaced/exchange-contract/schemas';
import type { RefusalCopy } from '../../../../data/types';
import { refusalCopy } from '../../../../data';
import { draftSchema, type Draft, type Order, type Preview, type TradeApi } from '../../trade-api';
import { isNetworkFailure, plainRefusal, readableCode } from './quote-flow';
import { maxBase } from './order-plan';
import { dec, divDown, floorToStep, str } from './trade-math';
import { clearPending, readPending, runGuarded, type BlockReason, type Pending } from './write-lock';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { keyOf } from '../../../../shared/resource-key';
import { useSettledRead } from '../../../../shared/settled-read';

export interface OrderRequest {
  symbol: string;
  side: 'buy' | 'sell';
  base: string;
}

export function buildDraft(request: OrderRequest, clientOrderId: string): Draft {
  return draftSchema.parse({
    symbol: request.symbol,
    side: request.side,
    type: 'market',
    amount: request.base,
    timeInForce: 'IOC',
    postOnly: false,
    clientOrderId,
  });
}

export const newClientOrderId = () => `buy:${crypto.randomUUID()}`;

export type PreviewOutcome =
  { kind: 'ok'; preview: Preview } | { kind: 'refused'; copy: RefusalCopy; code: string | null } | { kind: 'failed' };

export async function previewOrder(
  api: TradeApi,
  draft: Draft,
  context: { asset?: string; available?: string } = {},
): Promise<PreviewOutcome> {
  const result = await api.preview(draft);
  if (!result.ok) {
    if (isNetworkFailure(result) || result.reason === 'uncertain' || result.reason === 'unreachable') return { kind: 'failed' };
    return { kind: 'refused', copy: plainRefusal(result, context), code: result.code ?? null };
  }
  const preview = result.data;
  if (!preview.orderable || preview.refusals.length > 0) {
    const code = preview.refusals[0]?.code ?? null;
    return { kind: 'refused', copy: refusalCopy(readableCode(code), context), code };
  }
  if (preview.holdAmount === null || preview.holdAsset === null || preview.estimatedFee === null || preview.feeAsset === null)
    return { kind: 'refused', copy: refusalCopy('', context), code: null };
  return { kind: 'ok', preview };
}

export type Estimate =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; preview: Preview }
  | { state: 'refused'; copy: RefusalCopy; code: string | null }
  | { state: 'error' };

const ESTIMATE_DELAY_MS = 500;

export function useEstimate(api: TradeApi, request: OrderRequest | null, context: { asset?: string; available?: string }): Estimate {
  const key = request ? `${request.symbol}|${request.side}|${request.base}` : '';
  const answer = useSettledRead<Estimate>(request ? keyOf(api, key) : null, ESTIMATE_DELAY_MS, async () => {
    if (!request) return { state: 'idle' };
    let outcome: PreviewOutcome;
    try {
      outcome = await previewOrder(api, buildDraft(request, `est:${crypto.randomUUID()}`), context);
    } catch {
      outcome = { kind: 'failed' };
    }
    return outcome.kind === 'ok'
      ? { state: 'ready', preview: outcome.preview }
      : outcome.kind === 'refused'
        ? { state: 'refused', copy: outcome.copy, code: outcome.code }
        : { state: 'error' };
  });
  return answer === null ? { state: 'idle' } : answer === 'loading' ? { state: 'loading' } : answer;
}

export type PlaceOutcome =
  | { kind: 'blocked'; reason: BlockReason; pending?: Pending }
  | { kind: 'placed'; order: Order }
  | { kind: 'changed'; preview: Preview }
  | { kind: 'refused'; copy: RefusalCopy; code: string | null }
  | { kind: 'uncertain'; clientOrderId: string };

export async function placeOrder(
  api: TradeApi,
  userId: string | null,
  draft: Draft,
  reviewed: Preview,
  context: { asset?: string; available?: string },
  stillWanted: () => boolean,
): Promise<PlaceOutcome> {
  const pending: Pending = { kind: 'place', id: draft.clientOrderId, symbol: draft.symbol, startedAt: Date.now() };
  const guarded = await runGuarded(
    userId,
    { ...pending, id: crypto.randomUUID() },
    () => api.place({ ...draft, clientOrderId: crypto.randomUUID() }, reviewed, () => stillWanted()),
    () => false,
  );
  if (guarded.kind === 'blocked') return { kind: 'blocked', reason: guarded.reason, pending: guarded.pending };
  if (guarded.kind === 'threw') return { kind: 'uncertain', clientOrderId: draft.clientOrderId };
  const result = guarded.value;
  if (result.ok) return { kind: 'placed', order: result.data };
  if (result.reason === 'changed' && 'preview' in result) return { kind: 'changed', preview: result.preview };
  if (result.reason === 'uncertain') return { kind: 'uncertain', clientOrderId: draft.clientOrderId };
  return { kind: 'refused', copy: plainRefusal(result, context), code: result.code ?? null };
}

export type CheckOutcome = { kind: 'found'; order: Order } | { kind: 'notFound' } | { kind: 'failed' };

export async function checkOrder(api: TradeApi, userId: string | null, pending: Pending): Promise<CheckOutcome> {
  const result = await api.reconcile(pending.id, pending.symbol);
  if (!result.ok) return result.reason === 'uncertain' ? { kind: 'notFound' } : { kind: 'failed' };
  if (userId && !result.data.recoveryRequired) clearPending(userId, pending.id);
  return { kind: 'found', order: result.data };
}

export async function fetchFills(api: TradeApi, order: Order, pauseMs = 350): Promise<Trade[] | null> {
  const filled = dec(order.filled);
  if (filled === null || filled === 0n) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    const result = await api.fills(order.symbol, 500, undefined, order.timestamp - 1000);
    if (result.ok && fillsComplete(order, result.data)) return result.data;
  }
  return null;
}

function fillsComplete(order: Pick<Order, 'id' | 'filled'>, trades: readonly Trade[]): boolean {
  const filled = dec(order.filled);
  if (filled === null) return false;
  let sum = 0n;
  for (const trade of trades) {
    if (trade.order !== order.id) continue;
    const amount = dec(trade.amount);
    if (amount === null) return false;
    sum += amount;
  }
  return sum === filled;
}

export type MaxOutcome = { kind: 'ok'; base: string } | { kind: 'refused'; copy: RefusalCopy } | { kind: 'none' };

export async function computeMax(
  api: TradeApi,
  input: {
    symbol: string;
    side: 'buy' | 'sell';
    available: string | null;
    price: string | null;
    lot: string;
    spendAsset: string;
    smallest?: string | null;
  },
): Promise<MaxOutcome> {
  const available = dec(input.available);
  const lot = dec(input.lot);
  const price = dec(input.price);
  if (available === null || available <= 0n || lot === null || lot <= 0n) return { kind: 'none' };
  let guess: bigint;
  if (input.side === 'sell') guess = floorToStep(available, lot);
  else {
    if (price === null || price <= 0n) return { kind: 'none' };
    const raw = divDown(available, price);
    guess = raw === null ? 0n : floorToStep(raw, lot);
  }
  if (guess <= 0n) return { kind: 'none' };

  const half = floorToStep(guess / 2n, lot);
  const smallest = dec(input.smallest) ?? 0n;
  const probeSize = half > smallest ? half : smallest <= guess ? (smallest > 0n ? smallest : guess) : guess;
  const probe = await previewOrder(
    api,
    buildDraft({ symbol: input.symbol, side: input.side, base: str(probeSize) }, `max:${crypto.randomUUID()}`),
    {
      asset: input.spendAsset,
      available: input.available ?? undefined,
    },
  );
  if (probe.kind === 'refused') return { kind: 'refused', copy: probe.copy };
  if (probe.kind === 'failed') return { kind: 'none' };

  const feeBps = probe.preview.feeBps;
  const candidate = maxBase({
    side: input.side,
    available: input.available,
    holdPrice: probe.preview.protectionPrice,
    lot: input.lot,
    feeBps,
    feeAsset: probe.preview.feeAsset,
    spendAsset: input.spendAsset,
  });
  if (candidate === null) return { kind: 'none' };
  if (input.side === 'sell') return { kind: 'ok', base: candidate };

  let size = dec(candidate)!;
  for (let attempt = 0; attempt < 2 && size > 0n; attempt += 1) {
    const check = await previewOrder(
      api,
      buildDraft({ symbol: input.symbol, side: 'buy', base: str(size) }, `max:${crypto.randomUUID()}`),
      {
        asset: input.spendAsset,
      },
    );
    if (check.kind === 'ok') {
      const hold = dec(check.preview.holdAmount) ?? available + 1n;
      const fee = check.preview.feeAsset === input.spendAsset ? (dec(check.preview.estimatedFee) ?? available) : 0n;
      if (hold + fee <= available) return { kind: 'ok', base: str(size) };
    } else if (check.kind === 'failed') return { kind: 'none' };
    size -= lot;
  }
  return { kind: 'none' };
}

export function usePendingNote(userId: string | null) {
  const [note, setNote] = useState(() => readPending(userId));
  const refresh = () => setNote(readPending(userId));
  useWhenSet(userId ?? '', refresh);
  useEventListener(window, 'storage', refresh);
  useEventListener(window, 'trade-pending-change', refresh);
  return note;
}
