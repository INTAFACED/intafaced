import { createHash } from 'node:crypto';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { FuturesError } from '../position-service.js';

const CONDITIONAL_KINDS = ['stop_market', 'stop_limit', 'take_profit', 'trailing_stop'] as const;
export type ConditionalKind = (typeof CONDITIONAL_KINDS)[number];
export type ConditionalSide = 'buy' | 'sell';
export type ConditionalStatus = 'armed' | 'triggered' | 'filled' | 'cancelled' | 'failed';
export const CONDITIONAL_FINAL = {
  armed: false,
  triggered: false,
  filled: true,
  cancelled: true,
  failed: true,
} as const satisfies Record<ConditionalStatus, boolean>;
export type AttachmentLeg = 'take_profit' | 'stop_loss';
export type TriggerSource = 'mark' | 'last';

export interface ParsedConditional {
  readonly market: string;
  readonly kind: ConditionalKind;
  readonly side: ConditionalSide;
  readonly quantity: Amount;
  readonly triggerPrice: Amount | null;
  readonly limitPrice: Amount | null;
  readonly trailingDistance: Amount | null;
  readonly reduceOnly: true;
  readonly clientOrderId: string;
  readonly triggerSource: TriggerSource;
}

export interface CreateConditionalInput {
  readonly market: unknown;
  readonly kind: unknown;
  readonly side: unknown;
  readonly quantity: unknown;
  readonly triggerPrice?: unknown;
  readonly limitPrice?: unknown;
  readonly trailingDistance?: unknown;
  readonly reduceOnly?: unknown;
  readonly clientOrderId: unknown;
  readonly triggerSource?: unknown;
}

const FIELD_REQUIRED = 'trade.conditional_field_required';
const FIELD_UNSUPPORTED = 'trade.conditional_field_unsupported';
const AMOUNT_INVALID = 'trade.conditional_amount_invalid';

function isKind(value: unknown): value is ConditionalKind {
  return typeof value === 'string' && (CONDITIONAL_KINDS as readonly string[]).includes(value);
}

function parseDecimal(field: string, raw: string): Amount {
  try {
    const amount = parseAmount(raw);
    if (amount <= 0n) throw new Error('non-positive');
    return amount;
  } catch (err) {
    if (err instanceof FuturesError) throw err;
    throw new FuturesError(`${field} must be a positive decimal string`, AMOUNT_INVALID, 400);
  }
}

function decimalField(field: string, raw: unknown, mode: 'required' | 'forbidden'): Amount | null {
  const missing = raw === undefined || raw === null;
  if (mode === 'forbidden') {
    if (!missing) {
      throw new FuturesError(`${field} is not used for this kind`, FIELD_UNSUPPORTED, 400);
    }
    return null;
  }
  if (missing) throw new FuturesError(`${field} is required`, FIELD_REQUIRED, 400);
  if (typeof raw !== 'string') throw new FuturesError(`${field} must be a decimal string`, FIELD_UNSUPPORTED, 400);
  return parseDecimal(field, raw);
}

export const RISK_STOP_CLIENT_PREFIX = 'risk-stop:';

export function requireClientKey(raw: unknown, field: string, code: string): string {
  if (typeof raw !== 'string') throw new FuturesError(`${field} is required (1–64 chars)`, code, 400);
  const id = raw.trim();
  if (id.length < 1 || id.length > 64) throw new FuturesError(`${field} is required (1–64 chars)`, code, 400);
  return id;
}

export function validateConditional(input: CreateConditionalInput): ParsedConditional {
  if (typeof input.market !== 'string' || input.market.trim() === '') {
    throw new FuturesError('market is required', FIELD_REQUIRED, 400);
  }
  if (!isKind(input.kind)) {
    throw new FuturesError('conditional kind is not supported', 'trade.conditional_kind_unsupported', 400);
  }
  if (input.side !== 'buy' && input.side !== 'sell') {
    throw new FuturesError('side must be buy or sell', FIELD_REQUIRED, 400);
  }
  const quantity = decimalField('quantity', input.quantity, 'required');
  const clientOrderId = requireClientKey(input.clientOrderId, 'clientOrderId', 'trade.client_order_id_required');
  if (clientOrderId.startsWith(RISK_STOP_CLIENT_PREFIX)) {
    throw new FuturesError(`clientOrderId may not start with ${RISK_STOP_CLIENT_PREFIX}`, 'trade.client_order_id_reserved', 400);
  }
  if (input.reduceOnly === false) {
    throw new FuturesError('a conditional exit cannot open or enlarge a position', 'trade.conditional_reduce_only_required', 400);
  }
  if (input.reduceOnly !== undefined && input.reduceOnly !== true) {
    throw new FuturesError('reduceOnly must be true when it is sent', FIELD_UNSUPPORTED, 400);
  }

  const triggerSource = parseTriggerSource(input.triggerSource);
  const triggerMode = input.kind === 'trailing_stop' ? 'forbidden' : 'required';
  const limitMode = input.kind === 'stop_limit' ? 'required' : 'forbidden';
  const trailMode = input.kind === 'trailing_stop' ? 'required' : 'forbidden';
  return {
    market: input.market.trim(),
    kind: input.kind,
    side: input.side,
    quantity: quantity!,
    triggerPrice: decimalField('triggerPrice', input.triggerPrice, triggerMode),
    limitPrice: decimalField('limitPrice', input.limitPrice, limitMode),
    trailingDistance: decimalField('trailingDistance', input.trailingDistance, trailMode),
    reduceOnly: true,
    clientOrderId,
    triggerSource,
  };
}

function parseTriggerSource(raw: unknown): TriggerSource {
  if (raw === undefined || raw === null || raw === 'mark') return 'mark';
  if (raw === 'last') return 'last';
  if (raw === 'index') {
    throw new FuturesError(
      'the index price is not published on this deployment, so a trigger cannot be judged on it',
      'trade.trigger_source_unset',
      400,
    );
  }
  throw new FuturesError('triggerSource must be mark, last or index', 'trade.trigger_source_unsupported', 400);
}

export function requestHash(parts: Readonly<Record<string, string>>): string {
  const body = Object.keys(parts)
    .sort()
    .map((key) => `${key}=${parts[key]}`)
    .join('\n');
  return createHash('sha256').update(body).digest('hex');
}

export function conditionalHash(order: ParsedConditional): string {
  return requestHash({
    market: order.market,
    kind: order.kind,
    side: order.side,
    quantity: formatAmount(order.quantity),
    triggerPrice: order.triggerPrice == null ? '' : formatAmount(order.triggerPrice),
    limitPrice: order.limitPrice == null ? '' : formatAmount(order.limitPrice),
    trailingDistance: order.trailingDistance == null ? '' : formatAmount(order.trailingDistance),
    reduceOnly: 'true',
    ...(order.triggerSource !== 'mark' ? { triggerSource: order.triggerSource } : {}),
  });
}

export function triggerCrossed(input: {
  readonly kind: ConditionalKind;
  readonly side: ConditionalSide;
  readonly mark: Amount;
  readonly trigger: Amount;
}): boolean {
  const takeProfit = input.kind === 'take_profit';
  if (input.side === 'sell') return takeProfit ? input.mark >= input.trigger : input.mark <= input.trigger;
  return takeProfit ? input.mark <= input.trigger : input.mark >= input.trigger;
}

export function nextTrail(input: {
  readonly side: ConditionalSide;
  readonly extreme: Amount;
  readonly mark: Amount;
  readonly distance: Amount;
}): { readonly extreme: Amount; readonly trigger: Amount; readonly moved: boolean } {
  let extreme = input.extreme;
  let moved = false;
  if (input.side === 'sell' && input.mark > extreme) {
    extreme = input.mark;
    moved = true;
  } else if (input.side === 'buy' && input.mark < extreme) {
    extreme = input.mark;
    moved = true;
  }
  const trigger = (input.side === 'sell' ? extreme - input.distance : extreme + input.distance) as Amount;
  return { extreme, trigger, moved };
}

export function closingSide(positionSide: 'long' | 'short'): ConditionalSide {
  return positionSide === 'long' ? 'sell' : 'buy';
}

export function priceOnProtectionSide(input: {
  readonly positionSide: 'long' | 'short';
  readonly leg: AttachmentLeg;
  readonly mark: Amount;
  readonly price: Amount;
}): boolean {
  if (input.positionSide === 'long') {
    return input.leg === 'take_profit' ? input.price > input.mark : input.price < input.mark;
  }
  return input.leg === 'take_profit' ? input.price < input.mark : input.price > input.mark;
}
