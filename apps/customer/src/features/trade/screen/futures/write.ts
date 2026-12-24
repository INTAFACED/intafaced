import type { Position } from '@intafaced/exchange-contract/schemas';
import { wentNowhere, type ApiResult } from '../../../../shared/api';
import { dec, isPositive } from '../../../../data/decimal';
import { clearPending, readPending, runGuarded, type BlockReason, type Pending } from '../buy/write-lock';
import type {
  ConditionalOrder,
  FuturesApi,
  FuturesOrder,
  FuturesSplit,
  OpenInput,
  PlaceOrderInput,
  ReduceInput,
  Protection,
  Reverse,
  ReverseRequest,
  ProtectionInput,
  RiskStop,
  RiskStopInput,
  StopInput,
} from './api';
import { futuresRefusal, type FuturesRefusal } from './refusals';
import { sleep as pause } from '@intafaced/contracts/sleep';

export type Intent =
  | { op: 'open'; input: OpenInput }
  | { op: 'reduce'; input: ReduceInput }
  | { op: 'close'; positionId: string; symbol: string; side: 'long' | 'short'; size: string; clientCloseId: string }
  | { op: 'leverage'; input: { symbol: string; positionId: string; leverage: string; clientAdjustmentId: string } }
  | { op: 'margin-add'; input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string } }
  | { op: 'margin-reduce'; input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string } }
  | {
      op: 'protection';
      input: ProtectionInput & { symbol: string };
    }
  | { op: 'cancel-trigger'; input: { symbol: string; id: string } }
  | { op: 'place-trigger'; input: StopInput }
  | { op: 'reverse'; input: ReverseRequest }
  | { op: 'risk-stop'; input: RiskStopInput };

export function intentId(intent: Intent): string {
  switch (intent.op) {
    case 'open':
      return intent.input.clientOpenId;
    case 'reduce':
      return intent.input.clientOrderId;
    case 'close':
      return `close:${intent.positionId}`;
    case 'protection':
      return intent.input.clientRequestId;
    case 'cancel-trigger':
      return `cancel-trigger:${intent.input.id}`;
    case 'place-trigger':
      return intent.input.clientOrderId;
    case 'reverse':
      return intent.input.clientRequestId;
    case 'risk-stop':
      return intent.input.clientRequestId;
    default:
      return intent.input.clientAdjustmentId;
  }
}

function intentSymbol(intent: Intent): string {
  return intent.op === 'close' ? intent.symbol : intent.input.symbol;
}

const intentKey = (userId: string, id: string) => `futures-intent:${userId}:${id}`;

function saveIntent(userId: string, intent: Intent): boolean {
  try {
    localStorage.setItem(intentKey(userId, intentId(intent)), JSON.stringify(intent));
    return true;
  } catch {
    return false;
  }
}

export function loadIntent(userId: string, id: string): Intent | null {
  try {
    const raw = localStorage.getItem(intentKey(userId, id));
    return raw ? (JSON.parse(raw) as Intent) : null;
  } catch {
    return null;
  }
}

function dropIntent(userId: string, id: string): void {
  try {
    localStorage.removeItem(intentKey(userId, id));
  } catch {}
}

function nothingDone(order: FuturesOrder): Extract<ApiResult<never>, { ok: false }> | null {
  if (isPositive(order.filledQty)) return null;
  if (!['rejected', 'refused', 'cancelled'].includes(order.status)) return null;
  return {
    ok: false,
    reason: 'error',
    code: order.refusalCode ?? 'trade.futures_order_unfilled',
    message: 'The book did not fill this order and nothing rests.',
  };
}

function openOrder(input: OpenInput): PlaceOrderInput {
  return {
    symbol: input.symbol,
    side: input.side === 'long' ? 'buy' : 'sell',
    type: input.type,
    amount: input.size,
    ...(input.type === 'limit' && input.price ? { price: input.price } : {}),
    ...(input.type === 'limit' && input.priceCorrection ? { priceCorrection: input.priceCorrection } : {}),
    leverage: input.leverage,
    clientOrderId: input.clientOpenId,
    ...(input.collateralClass ? { collateralClass: input.collateralClass } : {}),
    ...(input.confirmTier !== undefined ? { confirmTier: input.confirmTier } : {}),
    ...(input.takeProfit ? { takeProfit: input.takeProfit } : {}),
    ...(input.stopLoss ? { stopLoss: input.stopLoss } : {}),
    ...(input.orderLabel ? { orderLabel: input.orderLabel } : {}),
  };
}

function reduceOrder(input: ReduceInput): PlaceOrderInput {
  return {
    symbol: input.symbol,
    side: input.side,
    type: input.type,
    amount: input.size,
    ...(input.type === 'limit' && input.price ? { price: input.price } : {}),
    ...(input.type === 'limit' && input.priceCorrection ? { priceCorrection: input.priceCorrection } : {}),
    reduceOnly: true,
    clientOrderId: input.clientOrderId,
    ...(input.orderLabel ? { orderLabel: input.orderLabel } : {}),
  };
}

async function sendSplit(api: FuturesApi, input: OpenInput): Promise<ApiResult<WriteResult>> {
  const placed = await api.placeSplit(openOrder(input));
  if (!placed.ok) return placed;
  const { orders, stopped } = placed.data;
  const none = orders.map(nothingDone);
  if (!stopped && orders.length > 0 && none.every((n) => n !== null)) return none[0]!;
  return { ok: true, data: { order: orders[0], orders, ...(stopped ? { stopped } : {}) } };
}

async function sendOrder(api: FuturesApi, intent: Extract<Intent, { op: 'open' | 'reduce' | 'close' }>): Promise<ApiResult<WriteResult>> {
  if (intent.op === 'open' && intent.input.split) return sendSplit(api, intent.input);
  const placed =
    intent.op === 'open'
      ? await api.placeOrder(openOrder(intent.input))
      : intent.op === 'reduce'
        ? await api.placeOrder(reduceOrder(intent.input))
        : await api.placeOrder(
            reduceOrder({
              symbol: intent.symbol,
              side: intent.side === 'long' ? 'sell' : 'buy',
              size: intent.size,
              type: 'market',
              clientOrderId: intent.clientCloseId,
            }),
          );
  if (!placed.ok) return placed;
  const none = nothingDone(placed.data);
  if (none) return none;
  if (intent.op !== 'close') return { ok: true, data: { order: placed.data } };
  const after = await api.position(intent.positionId);
  return { ok: true, data: after.ok ? { order: placed.data, position: after.data } : { order: placed.data } };
}

interface WriteResult {
  position?: Position;
  order?: FuturesOrder;
  orders?: FuturesOrder[];
  stopped?: FuturesSplit['stopped'];
  protection?: Protection;
  trigger?: ConditionalOrder;
  reverse?: Reverse;
  riskStop?: RiskStop;
}

const REVERSE_WORKING = new Set<Reverse['status']>(['closing', 'opening']);
const REVERSE_RESENDS = 4;
const REVERSE_RESEND_MS = 750;

async function sendAdjustment(
  api: FuturesApi,
  intent: Exclude<Intent, { op: 'open' | 'reduce' | 'close' }>,
): Promise<ApiResult<WriteResult>> {
  if (intent.op === 'protection') {
    const set = await api.setProtection(intent.input);
    return set.ok ? { ok: true, data: { protection: set.data } } : set;
  }
  if (intent.op === 'cancel-trigger') {
    const cancelled = await api.cancelConditional(intent.input.id);
    return cancelled.ok ? { ok: true, data: { trigger: cancelled.data } } : cancelled;
  }
  if (intent.op === 'place-trigger') {
    const armed = await api.createConditional(intent.input);
    return armed.ok ? { ok: true, data: { trigger: armed.data } } : armed;
  }
  if (intent.op === 'risk-stop') {
    const set = await api.setRiskStop(intent.input);
    return set.ok ? { ok: true, data: { riskStop: set.data } } : set;
  }
  if (intent.op === 'reverse') {
    let answer = await api.reverse(intent.input);
    for (let sent = 1; answer.ok && REVERSE_WORKING.has(answer.data.status) && sent <= REVERSE_RESENDS; sent += 1) {
      await pause(REVERSE_RESEND_MS);
      answer = await api.reverse(intent.input);
    }
    return answer.ok ? { ok: true, data: { reverse: answer.data } } : answer;
  }
  const result = await sendPosition(api, intent);
  return result.ok ? { ok: true, data: { position: result.data } } : result;
}

function send(api: FuturesApi, intent: Intent): Promise<ApiResult<WriteResult>> {
  return intent.op === 'open' || intent.op === 'reduce' || intent.op === 'close' ? sendOrder(api, intent) : sendAdjustment(api, intent);
}

function sendPosition(
  api: FuturesApi,
  intent: Exclude<
    Intent,
    { op: 'open' | 'reduce' | 'close' | 'protection' | 'cancel-trigger' | 'place-trigger' | 'reverse' | 'risk-stop' }
  >,
): Promise<ApiResult<Position>> {
  switch (intent.op) {
    case 'leverage':
      return api.setLeverage(intent.input);
    case 'margin-add':
      return api.addMargin(intent.input);
    case 'margin-reduce':
      return api.reduceMargin(intent.input);
  }
}

export type WriteOutcome =
  | { kind: 'blocked'; reason: BlockReason; pending?: Pending }
  | {
      kind: 'done';
      position?: Position;
      order?: FuturesOrder;
      orders?: FuturesOrder[];
      stopped?: FuturesSplit['stopped'];
      protection?: Protection;
      trigger?: ConditionalOrder;
      reverse?: Reverse;
      riskStop?: RiskStop;
    }
  | { kind: 'refused'; refusal: FuturesRefusal }
  | { kind: 'uncertain'; id: string; notFound?: boolean; found?: FuturesOrder[] };

const ROLLED_BACK_CODES: ReadonlySet<string> = new Set([
  'trade.mark_missing',
  'trade.mark_unusable',
  'trade.conditional_trigger_off',
  'trade.entry_protection_unmounted',
]);
const isDefinite = (result: { ok: boolean; reason?: string; code?: string }) =>
  !result.ok && result.reason === 'uncertain' && result.code !== undefined && ROLLED_BACK_CODES.has(result.code);

export async function runIntent(
  api: FuturesApi,
  userId: string | null,
  intent: Intent,
  options: { recheck?: boolean } = {},
): Promise<WriteOutcome> {
  const id = intentId(intent);
  const pending: Pending = { kind: 'position', id, symbol: intentSymbol(intent), startedAt: Date.now() };
  if (userId && !options.recheck && !saveIntent(userId, intent)) return { kind: 'blocked', reason: 'storage' };
  // One that is asked about again was sent before: a second try that went nowhere says nothing about it.
  const unsure = (result: Awaited<ReturnType<typeof send>>) =>
    !result.ok && ((result.reason === 'uncertain' && !isDefinite(result)) || (options.recheck === true && wentNowhere(result)));
  const guarded = await runGuarded(userId, pending, () => send(api, intent), unsure, options);
  if (guarded.kind === 'blocked') {
    if (userId && !options.recheck) dropIntent(userId, id);
    return { kind: 'blocked', reason: guarded.reason, pending: guarded.pending };
  }
  if (guarded.kind === 'threw') return { kind: 'uncertain', id };
  const result = guarded.value;
  if (result.ok) {
    if (userId) dropIntent(userId, id);
    return { kind: 'done', ...result.data };
  }
  if (unsure(result)) return { kind: 'uncertain', id };
  if (userId) dropIntent(userId, id);
  return { kind: 'refused', refusal: futuresRefusal(result) };
}

const SETTLED = new Set(['closed', 'liquidated', 'closing']);

async function lookup(api: FuturesApi, intent: Extract<Intent, { op: 'close' }>): Promise<Position | null | undefined> {
  const result = await api.position(intent.positionId);
  return result.ok ? result.data : result.code === 'trade.position_not_found' ? null : undefined;
}

async function lookupOrder(api: FuturesApi, clientOrderId: string): Promise<FuturesOrder | null | undefined> {
  const result = await api.orders('all');
  return result.ok ? (result.data.find((order) => order.clientOrderId === clientOrderId) ?? null) : undefined;
}

async function lookupChildren(api: FuturesApi, symbol: string, clientOpenId: string): Promise<FuturesOrder[] | undefined> {
  const result = await api.ordersOn(symbol);
  if (!result.ok) return undefined;
  const nth = (order: FuturesOrder) => {
    const rest = order.clientOrderId?.startsWith(`${clientOpenId}:`) ? order.clientOrderId.slice(clientOpenId.length + 1) : '';
    const child = /^(\d+):[0-9a-f]{8}$/.exec(rest);
    return child ? Number(child[1]) : null;
  };
  return result.data.filter((order) => nth(order) !== null).sort((a, b) => nth(a)! - nth(b)!);
}

function settle(userId: string, id: string, outcome: WriteOutcome): WriteOutcome {
  clearPending(userId, id);
  dropIntent(userId, id);
  return outcome;
}

export async function checkPending(
  api: FuturesApi,
  userId: string | null,
  pending: Pending,
  options: { resend?: boolean } = {},
): Promise<WriteOutcome> {
  if (!userId) return { kind: 'blocked', reason: 'signedOut' };
  const intent = loadIntent(userId, pending.id);
  if (!intent) return { kind: 'blocked', reason: 'unreadable' };
  if (intent.op === 'open' && intent.input.split && !options.resend) {
    const found = await lookupChildren(api, intent.input.symbol, intent.input.clientOpenId);
    if (found === undefined) return { kind: 'uncertain', id: pending.id };
    if (found.length === 0) return { kind: 'uncertain', id: pending.id, notFound: true };
    const total = found.reduce((sum, order) => sum + (dec(order.qty) ?? 0n), 0n);
    if (total === dec(intent.input.size)) return settle(userId, pending.id, { kind: 'done', order: found[0], orders: found });
    return { kind: 'uncertain', id: pending.id, notFound: true, found };
  } else if ((intent.op === 'open' || intent.op === 'reduce') && !options.resend) {
    const order = await lookupOrder(api, intentId(intent));
    if (order === undefined) return { kind: 'uncertain', id: pending.id };
    if (order === null) return { kind: 'uncertain', id: pending.id, notFound: true };
    const none = nothingDone(order);
    return settle(userId, pending.id, none ? { kind: 'refused', refusal: futuresRefusal(none) } : { kind: 'done', order });
  }
  if (intent.op === 'cancel-trigger') {
    const read = await api.conditionalOrder(intent.input.id);
    if (!read.ok) return { kind: 'uncertain', id: pending.id };
    if (read.data.status === 'cancelled') return settle(userId, pending.id, { kind: 'done', trigger: read.data });
    if (read.data.status !== 'armed')
      return settle(userId, pending.id, { kind: 'refused', refusal: futuresRefusal({ code: 'trade.conditional_not_cancellable' }) });
  }
  if (intent.op === 'close') {
    const found = await lookup(api, intent);
    if (found && SETTLED.has(found.status ?? '')) return settle(userId, pending.id, { kind: 'done', position: found });
    if (found === undefined) return { kind: 'uncertain', id: pending.id };
  }
  const outcome = await runIntent(api, userId, intent, { recheck: true });
  if (outcome.kind === 'done' || outcome.kind === 'refused') clearPending(userId, pending.id);
  return outcome;
}

export { readPending };
