import { randomUUID } from 'node:crypto';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Sql, TransactionSql } from 'postgres';
import { checkCloseQuantity } from '../desk-quantity.js';
import { FuturesError } from '../position-service.js';
import {
  FILL_WAIT_CODES,
  FUTURES_REDUCE_ONLY_EXCEEDS_POSITION,
  FUTURES_REDUCE_ONLY_NO_POSITION,
  orderFills,
  reservedReduceQty,
} from '../matched-orders.js';
import { refuseFuturesRestingLimit, type RestingLimitInput } from './resting.js';
import {
  closingSide,
  conditionalHash,
  nextTrail,
  priceOnProtectionSide,
  requestHash,
  requireClientKey,
  RISK_STOP_CLIENT_PREFIX,
  triggerCrossed,
  validateConditional,
  type AttachmentLeg,
  type ConditionalKind,
  type ConditionalSide,
  type ConditionalStatus,
  type CreateConditionalInput,
  type ParsedConditional,
  type TriggerSource,
} from './validate.js';

export interface ConditionalOrderView {
  readonly id: string;
  readonly market: string;
  readonly kind: ConditionalKind;
  readonly side: ConditionalSide;
  readonly quantity: string;
  readonly triggerPrice: string | null;
  readonly limitPrice: string | null;
  readonly trailingDistance: string | null;
  readonly trailExtreme: string | null;
  readonly reduceOnly: true;
  readonly clientOrderId: string;
  readonly positionId: string | null;
  readonly attachment: AttachmentLeg | null;
  readonly wholePosition: boolean;
  readonly status: ConditionalStatus;
  readonly cancelReason: string | null;
  readonly failureReason: string | null;
  readonly triggerSource: TriggerSource;
  readonly closeOrderId: string | null;
  readonly firedQuantity: string | null;
  readonly closedQuantity: string | null;
  readonly createdAt: string;
}

export interface ReduceOnInstruction {
  readonly userId: string;
  readonly symbol: string;
  readonly side: ConditionalSide;
  readonly type: 'market' | 'limit';
  readonly qty: Amount;
  readonly limitPrice?: Amount;
  readonly clientOrderId: string;
  readonly origin: { readonly kind: ConditionalOrigin };
}

export type ConditionalOrigin = 'stop' | 'take_profit' | 'stop_loss' | 'trailing_stop';

function conditionalOriginOf(row: { readonly kind: ConditionalKind; readonly attachment: AttachmentLeg | null }): ConditionalOrigin {
  if (row.attachment) return row.attachment;
  if (row.kind === 'take_profit') return 'take_profit';
  if (row.kind === 'trailing_stop') return 'trailing_stop';
  return 'stop';
}

export interface ReducePlaced {
  readonly orderId: string;
  readonly status: string;
  readonly qty: string;
  readonly filledQty: string;
  readonly refusalCode: string | null;
}

export interface ProtectionView {
  readonly positionId: string;
  readonly takeProfit: ConditionalOrderView | null;
  readonly stopLoss: ConditionalOrderView | null;
}

export interface ProtectionInput {
  readonly takeProfit?: unknown;
  readonly stopLoss?: unknown;
  readonly clientRequestId: unknown;
}

export interface EntryProtectionInput {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly: boolean;
  readonly clientOrderId: string;
  readonly takeProfit?: unknown;
  readonly stopLoss?: unknown;
}

export type EntryProtectionStatus = 'waiting' | 'armed' | 'done' | 'not_filled' | 'no_position' | 'not_placed';

const ENTRY_ORDER_WAIT_MS = 120_000;

function entryLegId(positionId: string, clientOrderId: string, generation: number, leg: 'tp' | 'sl'): string {
  return generation === 0 ? `entry:${positionId}:${clientOrderId}:${leg}` : `entry:${positionId}:${clientOrderId}:${generation}:${leg}`;
}

export interface EntryProtectionView {
  readonly id: string;
  readonly symbol: string;
  readonly clientOrderId: string;
  readonly side: 'buy' | 'sell';
  readonly takeProfit: string | null;
  readonly stopLoss: string | null;
  readonly status: EntryProtectionStatus;
  readonly armedQuantity: string;
  readonly takeProfitClientOrderId: string | null;
  readonly stopLossClientOrderId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface EntryRow {
  id: string;
  user_id: string;
  market_id: string;
  symbol: string;
  client_order_id: string;
  side: 'buy' | 'sell';
  take_profit: string | null;
  stop_loss: string | null;
  request_hash: string;
  status: EntryProtectionStatus;
  armed_quantity: string;
  position_id: string | null;
  earlier_quantity: string;
  generation: number;
  created_at: Date;
  updated_at: Date;
}

function presentEntry(row: EntryRow): EntryProtectionView {
  const pos = row.position_id;
  return {
    id: row.id,
    symbol: row.symbol,
    clientOrderId: row.client_order_id,
    side: row.side,
    takeProfit: money(row.take_profit),
    stopLoss: money(row.stop_loss),
    status: row.status,
    armedQuantity: formatAmount(parseAmount(row.armed_quantity)),
    takeProfitClientOrderId: pos != null && row.take_profit != null ? entryLegId(pos, row.client_order_id, row.generation, 'tp') : null,
    stopLossClientOrderId: pos != null && row.stop_loss != null ? entryLegId(pos, row.client_order_id, row.generation, 'sl') : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const TRIGGER_OFF =
  'conditional orders cannot be armed: the trigger job is off (TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED / TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS)';

export interface ConditionalOrderDeps {
  readonly sql: Sql;
  readonly triggerScheduled: boolean;
  publishedMark(marketId: string, symbol: string): Promise<string | null>;
  closeQuantity(userId: string, positionId: string, input: { quantity: Amount; clientCloseId: string }): Promise<unknown>;
  placeLimit(input: RestingLimitInput): Promise<{ orderId: string }>;
  readonly placeReduce?: ((input: ReduceOnInstruction, instructionId: string) => Promise<ReducePlaced>) | null;
  readonly listFinishedLimit?: number;
  readonly entryOrderWaitMs?: number;
}

interface FireResult {
  readonly attempt?: number;
  readonly qty?: string;
  readonly orderId?: string;
  readonly restingOrderId?: string;
  readonly filledQty?: string;
  readonly closed?: string;
}

const PASSING_REFUSALS = new Set([...FILL_WAIT_CODES, 'trade.futures_submit_unknown', 'authority.unavailable']);
const PRE_BOOK = new Set(['pending', 'held', 'submitting', 'submit_unknown']);

function bookKey(id: string): string {
  return `book:${id}`;
}

function bookClientId(id: string, attempt: number): string {
  return attempt > 0 ? `cond:${id}:${attempt}` : `cond:${id}`;
}

interface OrderRow {
  id: string;
  user_id: string;
  market_id: string;
  position_id: string | null;
  client_order_id: string;
  kind: ConditionalKind;
  side: ConditionalSide;
  quantity: string;
  trigger_price: string | null;
  limit_price: string | null;
  trailing_distance: string | null;
  trail_extreme: string | null;
  trigger_source: TriggerSource;
  reduce_only: boolean;
  attachment: AttachmentLeg | null;
  part_leg: boolean;
  status: ConditionalStatus;
  cancel_reason: string | null;
  failure_reason: string | null;
  trigger_key: string | null;
  request_hash: string;
  result: unknown;
  created_at: Date | string;
  symbol: string;
}

interface ReducingPosition {
  id: string;
  kind: string;
  symbol: string;
  lot_size: string | null;
  position_id: string | null;
  position_side: 'long' | 'short' | null;
  size: string | null;
}

const LOCK_TIMEOUT_MS = 3_000;
const NOT_FOUND = 'trade.conditional_not_found';
const LIST_FINISHED_LIMIT = 100;

function money(raw: string | null): string | null {
  if (raw == null) return null;
  return formatAmount(parseAmount(raw));
}

function wholeLeg(row: Pick<OrderRow, 'attachment' | 'part_leg'>): boolean {
  return row.attachment != null && row.part_leg !== true;
}

function fireResult(raw: unknown): FireResult {
  return raw != null && typeof raw === 'object' ? (raw as FireResult) : {};
}

function present(row: OrderRow): ConditionalOrderView {
  const created = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  const fired = fireResult(row.result);
  return {
    id: row.id,
    market: row.symbol,
    kind: row.kind,
    side: row.side,
    quantity: formatAmount(parseAmount(row.quantity)),
    triggerPrice: money(row.trigger_price),
    limitPrice: money(row.limit_price),
    trailingDistance: money(row.trailing_distance),
    trailExtreme: money(row.trail_extreme),
    reduceOnly: true,
    clientOrderId: row.client_order_id,
    positionId: row.position_id,
    attachment: row.attachment,
    wholePosition: wholeLeg(row),
    status: row.status,
    cancelReason: row.cancel_reason,
    failureReason: row.failure_reason,
    triggerSource: row.trigger_source ?? 'mark',
    closeOrderId: fired.orderId ?? fired.restingOrderId ?? null,
    firedQuantity: fired.qty == null ? null : formatAmount(parseAmount(fired.qty)),
    closedQuantity: fired.closed == null ? null : formatAmount(parseAmount(fired.closed)),
    createdAt: created.toISOString(),
  };
}

function failureCode(err: unknown): string {
  if (err instanceof FuturesError) return err.code;
  return 'trade.conditional_close_failed';
}

function refusalCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z_]+\.[a-z0-9_.]+$/.test(code) ? code : null;
}

function passes(err: unknown, code: string | null): boolean {
  if (code != null && PASSING_REFUSALS.has(code)) return true;
  const status = (err as { status?: unknown } | null)?.status;
  return code == null || (typeof status === 'number' && status >= 500);
}

function protectionLeg(field: string, raw: unknown): { price: Amount; quantity: Amount | null } | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') return { price: optionalPrice(field, raw)!, quantity: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new FuturesError(`${field} must be a price or { price, quantity }`, 'trade.conditional_amount_invalid', 400);
  }
  const leg = raw as { price?: unknown; quantity?: unknown };
  const price = optionalPrice(`${field}.price`, leg.price);
  if (price == null) throw new FuturesError(`${field}.price is required`, 'trade.conditional_amount_invalid', 400);
  return { price, quantity: optionalPrice(`${field}.quantity`, leg.quantity) };
}

function optionalPrice(field: string, raw: unknown): Amount | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new FuturesError(`${field} must be a decimal string`, 'trade.conditional_amount_invalid', 400);
  }
  try {
    const amount = parseAmount(raw);
    if (amount <= 0n) throw new Error('non-positive');
    return amount;
  } catch (err) {
    if (err instanceof FuturesError) throw err;
    throw new FuturesError(`${field} must be a positive decimal string`, 'trade.conditional_amount_invalid', 400);
  }
}

export function createConditionalOrderService(deps: ConditionalOrderDeps) {
  const { sql } = deps;

  const linkedSibling = (q: Sql | TransactionSql = sql) => q`
    f.part_leg AND s.part_leg AND s.id <> f.id
    AND s.user_id = f.user_id AND s.position_id = f.position_id
    AND s.attachment IS NOT NULL AND s.attachment <> f.attachment
    AND s.request_hash = f.request_hash
    AND left(s.client_order_id, -3) = left(f.client_order_id, -3)
  `;

  async function findByClient(userId: string, clientOrderId: string): Promise<OrderRow | null> {
    const [row] = await sql<OrderRow[]>`
      SELECT o.*, m.symbol
      FROM trade.futures_conditional_orders o
      JOIN trade.markets m ON m.id = o.market_id
      WHERE o.user_id = ${userId} AND o.client_order_id = ${clientOrderId}
    `;
    return row ?? null;
  }

  async function findOwn(userId: string, id: string): Promise<OrderRow | null> {
    const [row] = await sql<OrderRow[]>`
      SELECT o.*, m.symbol
      FROM trade.futures_conditional_orders o
      JOIN trade.markets m ON m.id = o.market_id
      WHERE o.id = ${id} AND o.user_id = ${userId}
    `;
    return row ?? null;
  }

  async function reducingPosition(userId: string, market: string, side: ConditionalSide): Promise<ReducingPosition> {
    const [row] = await sql<ReducingPosition[]>`
      SELECT m.id, m.kind, m.symbol, m.lot_size,
             p.id AS position_id, p.side AS position_side, p.size
      FROM trade.markets m
      LEFT JOIN trade.positions p
        ON p.market_id = m.id
       AND p.user_id = ${userId}
       AND p.status = 'open'
       AND (
         (p.side = 'long' AND ${side} = 'sell')
         OR (p.side = 'short' AND ${side} = 'buy')
       )
      WHERE m.symbol = ${market}
      LIMIT 1
    `;
    if (!row) throw new FuturesError('market not found', 'trade.market_not_found', 404);
    if (row.kind !== 'futures') {
      throw new FuturesError('market is not a futures market', 'trade.conditional_market_not_futures', 400);
    }
    if (row.position_id == null || row.size == null || row.position_side == null) {
      throw new FuturesError('order would not reduce an open position', 'trade.conditional_would_increase', 400);
    }
    return row;
  }

  async function insertOrder(
    tx: TransactionSql,
    input: {
      userId: string;
      marketId: string;
      symbol: string;
      positionId: string;
      clientOrderId: string;
      kind: ConditionalKind;
      side: ConditionalSide;
      quantity: Amount;
      triggerPrice: Amount | null;
      limitPrice: Amount | null;
      trailingDistance: Amount | null;
      trailExtreme: Amount | null;
      attachment: AttachmentLeg | null;
      partLeg?: boolean;
      triggerSource?: TriggerSource;
      requestHash: string;
    },
  ): Promise<OrderRow> {
    const id = randomUUID();
    const [row] = await tx<OrderRow[]>`
      INSERT INTO trade.futures_conditional_orders (
        id, user_id, market_id, position_id, client_order_id, kind, side, quantity,
        trigger_price, limit_price, trailing_distance, trail_extreme, trigger_source, reduce_only,
        attachment, part_leg, status, request_hash
      ) VALUES (
        ${id}, ${input.userId}, ${input.marketId}, ${input.positionId}, ${input.clientOrderId},
        ${input.kind}, ${input.side}, ${formatAmount(input.quantity)},
        ${input.triggerPrice == null ? null : formatAmount(input.triggerPrice)},
        ${input.limitPrice == null ? null : formatAmount(input.limitPrice)},
        ${input.trailingDistance == null ? null : formatAmount(input.trailingDistance)},
        ${input.trailExtreme == null ? null : formatAmount(input.trailExtreme)},
        ${input.triggerSource ?? 'mark'}, true, ${input.attachment}, ${input.partLeg === true}, 'armed', ${input.requestHash}
      )
      RETURNING *
    `;
    return { ...row!, symbol: input.symbol };
  }

  async function sourcePrice(source: TriggerSource, marketId: string, symbol: string): Promise<string | null> {
    if (source === 'mark') return deps.publishedMark(marketId, symbol);
    const [last] = await sql<{ price: string }[]>`
      SELECT price FROM (
        (SELECT engine_sequence, price FROM trade.futures_order_fills
          WHERE market_id = ${marketId} ORDER BY engine_sequence DESC LIMIT 1)
        UNION ALL
        (SELECT engine_sequence, price FROM trade.futures_fill_waits
          WHERE market_id = ${marketId} ORDER BY engine_sequence DESC LIMIT 1)
      ) newest
      ORDER BY engine_sequence DESC
      LIMIT 1
    `;
    return last ? formatAmount(parseAmount(last.price)) : null;
  }

  function sourceMissing(source: TriggerSource): FuturesError {
    return source === 'mark'
      ? new FuturesError('published mark is missing — a trail is not armed at an invented price', 'trade.mark_missing', 409)
      : new FuturesError(
          'this market has not traded yet, so there is no last price to judge a trigger on',
          'trade.last_price_missing',
          409,
        );
  }

  async function create(userId: string, raw: CreateConditionalInput): Promise<{ order: ConditionalOrderView; replay: boolean }> {
    const parsed: ParsedConditional = validateConditional(raw);
    const hash = conditionalHash(parsed);
    const existing = await findByClient(userId, parsed.clientOrderId);
    if (existing) {
      if (existing.request_hash !== hash) {
        throw new FuturesError('clientOrderId was already used for a different conditional order', 'trade.client_order_id_conflict', 409);
      }
      return { order: present(existing), replay: true };
    }

    if (!deps.triggerScheduled) {
      throw new FuturesError(TRIGGER_OFF, 'trade.conditional_trigger_off', 503);
    }

    const position = await reducingPosition(userId, parsed.market, parsed.side);
    const size = parseAmount(position.size!);
    const lot = checkCloseQuantity({
      quantity: parsed.quantity,
      size,
      lotSize: position.lot_size == null ? null : parseAmount(position.lot_size),
    });
    if (!lot.ok) throw new FuturesError(lot.reason, lot.code, 400);

    let triggerPrice = parsed.triggerPrice;
    let trailExtreme: Amount | null = null;
    const startRaw = await sourcePrice(parsed.triggerSource, position.id, position.symbol);
    const needsPrice = parsed.kind === 'trailing_stop' || parsed.triggerSource === 'last';
    if (needsPrice && startRaw == null) throw sourceMissing(parsed.triggerSource);
    if (
      parsed.triggerPrice != null &&
      startRaw != null &&
      triggerCrossed({ kind: parsed.kind, side: parsed.side, mark: parseAmount(startRaw), trigger: parsed.triggerPrice })
    ) {
      throw new FuturesError(
        `the trigger is already reached on the ${parsed.triggerSource === 'last' ? 'last trade' : 'mark price'}, so it would fire at once`,
        'trade.conditional_already_crossed',
        400,
      );
    }
    if (parsed.kind === 'trailing_stop' && parsed.trailingDistance != null) {
      const trailed = nextTrail({
        side: parsed.side,
        extreme: parseAmount(startRaw!),
        mark: parseAmount(startRaw!),
        distance: parsed.trailingDistance,
      });
      if (trailed.trigger <= 0n) {
        throw new FuturesError('trailing distance leaves no positive trigger', 'trade.conditional_trail_unusable', 400);
      }
      triggerPrice = trailed.trigger;
      trailExtreme = trailed.extreme;
    }

    try {
      const row = await insertOrder(sql as unknown as TransactionSql, {
        userId,
        marketId: position.id,
        symbol: position.symbol,
        positionId: position.position_id!,
        clientOrderId: parsed.clientOrderId,
        kind: parsed.kind,
        side: parsed.side,
        quantity: parsed.quantity,
        triggerPrice,
        limitPrice: parsed.limitPrice,
        trailingDistance: parsed.trailingDistance,
        trailExtreme,
        attachment: null,
        triggerSource: parsed.triggerSource,
        requestHash: hash,
      });
      return { order: present(row), replay: false };
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
      const again = await findByClient(userId, parsed.clientOrderId);
      if (!again || again.request_hash !== hash) {
        throw new FuturesError('clientOrderId was already used for a different conditional order', 'trade.client_order_id_conflict', 409);
      }
      return { order: present(again), replay: true };
    }
  }

  async function list(userId: string): Promise<ConditionalOrderView[]> {
    const finished = deps.listFinishedLimit ?? LIST_FINISHED_LIMIT;
    const rows = await sql<OrderRow[]>`
      SELECT o.*, m.symbol
      FROM trade.futures_conditional_orders o
      JOIN trade.markets m ON m.id = o.market_id
      WHERE o.user_id = ${userId}
        AND (
          o.status IN ('armed', 'triggered')
          OR o.id IN (
            SELECT f.id FROM trade.futures_conditional_orders f
            WHERE f.user_id = ${userId} AND f.status NOT IN ('armed', 'triggered')
            ORDER BY f.created_at DESC, f.id DESC
            LIMIT ${finished}
          )
        )
      ORDER BY o.created_at, o.id
    `;
    return rows.map(present);
  }

  async function get(userId: string, id: string): Promise<ConditionalOrderView> {
    const row = await findOwn(userId, id);
    if (!row) throw new FuturesError('conditional order not found', NOT_FOUND, 404);
    return present(row);
  }

  async function cancel(userId: string, id: string): Promise<ConditionalOrderView> {
    await sql`
      UPDATE trade.futures_conditional_orders
      SET status = 'cancelled', cancel_reason = 'cancelled', updated_at = now()
      WHERE id = ${id} AND user_id = ${userId} AND status = 'armed'
    `;
    const row = await findOwn(userId, id);
    if (!row) throw new FuturesError('conditional order not found', NOT_FOUND, 404);
    if (row.status === 'cancelled') return present(row);
    throw new FuturesError(`conditional order is ${row.status}`, 'trade.conditional_not_cancellable', 409);
  }

  async function replaceProtection(userId: string, positionId: string, raw: ProtectionInput): Promise<ProtectionView> {
    const clientRequestId = requireClientKey(raw.clientRequestId, 'clientRequestId', 'trade.client_request_id_required');
    const tpLeg = protectionLeg('takeProfit', raw.takeProfit);
    const slLeg = protectionLeg('stopLoss', raw.stopLoss);
    const takeProfit = tpLeg?.price ?? null;
    const stopLoss = slLeg?.price ?? null;
    const hash = requestHash({
      positionId,
      takeProfit: takeProfit == null ? '' : formatAmount(takeProfit),
      stopLoss: stopLoss == null ? '' : formatAmount(stopLoss),
      ...(tpLeg?.quantity != null ? { takeProfitQuantity: formatAmount(tpLeg.quantity) } : {}),
      ...(slLeg?.quantity != null ? { stopLossQuantity: formatAmount(slLeg.quantity) } : {}),
    });

    return sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL lock_timeout = ${LOCK_TIMEOUT_MS}`);
      const [pos] = await tx<
        {
          id: string;
          user_id: string;
          side: 'long' | 'short';
          size: string;
          status: string;
          market_id: string;
          symbol: string;
          kind: string;
          lot_size: string | null;
        }[]
      >`
        SELECT p.id, p.user_id, p.side, p.size, p.status, p.market_id, m.symbol, m.kind, m.lot_size
        FROM trade.positions p
        JOIN trade.markets m ON m.id = p.market_id
        WHERE p.id = ${positionId} AND p.user_id = ${userId}
        FOR UPDATE OF p
      `;
      if (!pos) throw new FuturesError('position not found', 'trade.position_not_found', 404);
      if (pos.kind !== 'futures') {
        throw new FuturesError('market is not a futures market', 'trade.conditional_market_not_futures', 400);
      }
      if (pos.status !== 'open') throw new FuturesError(`position is ${pos.status}`, 'trade.position_not_open', 400);

      const [prior] = await tx<{ request_hash: string; result: ProtectionView }[]>`
        SELECT request_hash, result
        FROM trade.futures_protection_requests
        WHERE user_id = ${userId} AND client_request_id = ${clientRequestId}
      `;
      if (prior) {
        if (prior.request_hash !== hash) {
          throw new FuturesError(
            'clientRequestId was already used for a different protection replace',
            'trade.client_order_id_conflict',
            409,
          );
        }
        return prior.result;
      }

      if ((takeProfit != null || stopLoss != null) && !deps.triggerScheduled) {
        throw new FuturesError(TRIGGER_OFF, 'trade.conditional_trigger_off', 503);
      }

      const markRaw = await deps.publishedMark(pos.market_id, pos.symbol);
      if (markRaw == null) {
        throw new FuturesError('published mark is missing — protection is not priced from an invented mark', 'trade.mark_missing', 409);
      }
      const mark = parseAmount(markRaw);
      if (takeProfit != null && !priceOnProtectionSide({ positionSide: pos.side, leg: 'take_profit', mark, price: takeProfit })) {
        throw new FuturesError('takeProfit is on the wrong side of the mark', 'trade.protection_wrong_side', 400);
      }
      if (stopLoss != null && !priceOnProtectionSide({ positionSide: pos.side, leg: 'stop_loss', mark, price: stopLoss })) {
        throw new FuturesError('stopLoss is on the wrong side of the mark', 'trade.protection_wrong_side', 400);
      }

      const size = parseAmount(pos.size);
      const lotSize = pos.lot_size == null ? null : parseAmount(pos.lot_size);
      for (const leg of [tpLeg, slLeg]) {
        if (leg == null) continue;
        const lot = checkCloseQuantity({ quantity: leg.quantity ?? size, size, lotSize });
        if (!lot.ok) throw new FuturesError(lot.reason, lot.code, 400);
      }

      await tx`
        UPDATE trade.futures_conditional_orders
        SET status = 'cancelled', cancel_reason = 'replaced', updated_at = now()
        WHERE position_id = ${pos.id} AND user_id = ${userId} AND attachment IS NOT NULL AND status = 'armed'
      `;

      const side = closingSide(pos.side);
      const legs = {
        positionId: pos.id,
        takeProfit: null as ConditionalOrderView | null,
        stopLoss: null as ConditionalOrderView | null,
      };
      if (takeProfit != null) {
        const row = await insertOrder(tx, {
          userId,
          marketId: pos.market_id,
          symbol: pos.symbol,
          positionId: pos.id,
          clientOrderId: `p:${clientRequestId}:tp`,
          kind: 'take_profit',
          side,
          quantity: tpLeg?.quantity ?? size,
          triggerPrice: takeProfit,
          limitPrice: null,
          trailingDistance: null,
          trailExtreme: null,
          attachment: 'take_profit',
          partLeg: tpLeg?.quantity != null,
          requestHash: hash,
        });
        legs.takeProfit = present(row);
      }
      if (stopLoss != null) {
        const row = await insertOrder(tx, {
          userId,
          marketId: pos.market_id,
          symbol: pos.symbol,
          positionId: pos.id,
          clientOrderId: `p:${clientRequestId}:sl`,
          kind: 'stop_market',
          side,
          quantity: slLeg?.quantity ?? size,
          triggerPrice: stopLoss,
          limitPrice: null,
          trailingDistance: null,
          trailExtreme: null,
          attachment: 'stop_loss',
          partLeg: slLeg?.quantity != null,
          requestHash: hash,
        });
        legs.stopLoss = present(row);
      }
      await tx`
        INSERT INTO trade.futures_protection_requests (user_id, client_request_id, position_id, request_hash, result)
        VALUES (${userId}, ${clientRequestId}, ${pos.id}, ${hash}, ${tx.json(legs as never)})
      `;
      return legs;
    });
  }

  async function markFailed(id: string, key: string, err: unknown): Promise<void> {
    const code = failureCode(err);
    await sql`
      UPDATE trade.futures_conditional_orders
      SET status = 'failed', failure_reason = ${code}, updated_at = now()
      WHERE id = ${id} AND trigger_key = ${key} AND status = 'triggered'
    `;
  }

  async function cancelPositionGone(id: string, key: string): Promise<void> {
    await sql`
      UPDATE trade.futures_conditional_orders
      SET status = 'cancelled', cancel_reason = 'position_gone', updated_at = now()
      WHERE id = ${id} AND trigger_key = ${key} AND status = 'triggered'
    `;
  }

  async function fireQuantity(row: OrderRow, key: string): Promise<Amount | 'gone' | 'no_room'> {
    const fired = fireResult(row.result);
    if (fired.qty != null) return parseAmount(fired.qty);
    const [pos] = await sql<{ id: string; size: string; status: string }[]>`
      SELECT id, size, status FROM trade.positions WHERE id = ${row.position_id} AND user_id = ${row.user_id}
    `;
    if (!pos || pos.status !== 'open') return 'gone';
    const room = parseAmount(pos.size) - (await reservedReduceQty(sql, pos.id));
    const left = parseAmount(row.quantity) - parseAmount(fired.closed ?? '0');
    const qty = wholeLeg(row) ? room : left < room ? left : room;
    if (qty <= 0n) {
      const [now] = await sql<{ result: unknown }[]>`SELECT result FROM trade.futures_conditional_orders WHERE id = ${row.id}`;
      const theirs = fireResult(now?.result);
      return theirs.qty != null && (theirs.attempt ?? 0) === (fired.attempt ?? 0) ? parseAmount(theirs.qty) : 'no_room';
    }
    const [fixed] = await sql<{ result: unknown }[]>`
      UPDATE trade.futures_conditional_orders
      SET result = COALESCE(result, '{}'::jsonb) || ${sql.json({ qty: formatAmount(qty) })}, updated_at = now()
      WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered' AND (result ->> 'qty') IS NULL
      RETURNING result
    `;
    if (fixed) return qty;
    const [again] = await sql<{ result: unknown }[]>`SELECT result FROM trade.futures_conditional_orders WHERE id = ${row.id}`;
    const theirs = fireResult(again?.result).qty;
    return theirs == null ? 'gone' : parseAmount(theirs);
  }

  async function executeThroughBook(
    row: OrderRow,
    key: string,
    place: (input: ReduceOnInstruction, instructionId: string) => Promise<ReducePlaced>,
  ): Promise<void> {
    if (row.kind === 'stop_limit' && row.limit_price == null) {
      await markFailed(row.id, key, new FuturesError('limitPrice is required', 'trade.conditional_field_required', 400));
      return;
    }
    const fired = fireResult(row.result);
    const attempt = fired.attempt ?? 0;
    const closed = parseAmount(fired.closed ?? '0');
    const qty = await fireQuantity(row, key);
    if (qty === 'gone') {
      if (closed > 0n) await setOutcome(row.id, key, 'filled', null, fired);
      else await cancelPositionGone(row.id, key);
      return;
    }
    if (qty === 'no_room') {
      await setOutcome(row.id, key, 'failed', FUTURES_REDUCE_ONLY_EXCEEDS_POSITION, fired);
      return;
    }
    let placed: ReducePlaced;
    try {
      placed = await place(
        {
          userId: row.user_id,
          symbol: row.symbol,
          side: row.side,
          type: row.kind === 'stop_limit' ? 'limit' : 'market',
          qty,
          ...(row.kind === 'stop_limit' ? { limitPrice: parseAmount(row.limit_price!) } : {}),
          clientOrderId: bookClientId(row.id, attempt),
          origin: { kind: conditionalOriginOf(row) },
        },
        row.id,
      );
    } catch (err) {
      const code = refusalCode(err);
      if (code === FUTURES_REDUCE_ONLY_NO_POSITION) {
        if (closed > 0n) await setOutcome(row.id, key, 'filled', null, fired);
        else await cancelPositionGone(row.id, key);
      } else if (!passes(err, code)) {
        await setOutcome(row.id, key, 'failed', code, { ...fired, qty: formatAmount(qty) });
      }
      return;
    }
    const result: FireResult = { ...fired, qty: formatAmount(qty), orderId: placed.orderId, filledQty: placed.filledQty };
    if (placed.status === 'rejected' || placed.status === 'refused') {
      await setOutcome(row.id, key, 'failed', placed.refusalCode ?? 'trade.futures_engine_refused', result);
      return;
    }
    if (PRE_BOOK.has(placed.status)) {
      await keepWorking(row.id, key, result);
      return;
    }
    if (row.kind === 'stop_limit') {
      if (placed.status === 'open' || placed.status === 'filled') await setOutcome(row.id, key, 'filled', null, result);
      else await setOutcome(row.id, key, 'failed', `trade.conditional_order_${placed.status}`, result);
      return;
    }
    const nowClosed = closed + parseAmount(placed.filledQty);
    if (placed.status === 'filled') {
      await setOutcome(row.id, key, 'filled', null, { ...result, closed: formatAmount(nowClosed) });
      return;
    }
    if (placed.status === 'cancelled') {
      const fills = await orderFills(sql, placed.orderId);
      if (fills == null || fills.engine == null || fills.settled < fills.engine) {
        await keepWorking(row.id, key, result);
        return;
      }
      const finalClosed = closed + fills.settled;
      if (!wholeLeg(row) && finalClosed >= parseAmount(row.quantity)) {
        await setOutcome(row.id, key, 'filled', null, {
          ...result,
          filledQty: formatAmount(fills.settled),
          closed: formatAmount(finalClosed),
        });
        return;
      }
      const next = {
        attempt: attempt + 1,
        closed: formatAmount(finalClosed),
        orderId: placed.orderId,
        filledQty: formatAmount(fills.settled),
      };
      await sql`
        UPDATE trade.futures_conditional_orders
        SET result = ${sql.json(next)},
            updated_at = now()
        WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered'
          AND COALESCE((result ->> 'attempt')::int, 0) = ${attempt}
      `;
      return;
    }
    await keepWorking(row.id, key, result);
  }

  async function keepWorking(id: string, key: string, result: FireResult): Promise<void> {
    await sql`
      UPDATE trade.futures_conditional_orders SET result = ${sql.json(result as never)}, updated_at = now()
      WHERE id = ${id} AND trigger_key = ${key} AND status = 'triggered'
    `;
  }

  async function setOutcome(
    id: string,
    key: string,
    status: 'filled' | 'failed',
    reason: string | null,
    result: FireResult,
  ): Promise<void> {
    await sql`
      WITH done AS (
        UPDATE trade.futures_conditional_orders
        SET status = ${status}, failure_reason = ${reason}, result = ${sql.json(result as never)}, updated_at = now()
        WHERE id = ${id} AND trigger_key = ${key} AND status = 'triggered'
        RETURNING *
      )
      UPDATE trade.futures_conditional_orders s
      SET status = 'cancelled', cancel_reason = 'linked', updated_at = now()
      FROM done f
      WHERE f.status = 'filled' AND ${linkedSibling()} AND s.status = 'armed'
    `;
  }

  async function executeClaimed(row: OrderRow): Promise<void> {
    if (deps.placeReduce) {
      await executeThroughBook(row, bookKey(row.id), deps.placeReduce);
      return;
    }
    const key = `fire:${row.id}`;
    const [pos] = await sql<{ id: string; status: string; size: string }[]>`
      SELECT id, status, size FROM trade.positions
      WHERE id = ${row.position_id} AND user_id = ${row.user_id}
    `;
    if (!pos || pos.status !== 'open') {
      await sql`
        UPDATE trade.futures_conditional_orders
        SET status = 'cancelled', cancel_reason = 'position_gone', updated_at = now()
        WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered'
      `;
      return;
    }
    if (row.kind === 'stop_limit') {
      if (row.limit_price == null) {
        await markFailed(row.id, key, new FuturesError('limitPrice is required', 'trade.conditional_field_required', 400));
        return;
      }
      try {
        const placed = await deps.placeLimit({
          userId: row.user_id,
          market: row.symbol,
          side: row.side,
          quantity: formatAmount(parseAmount(row.quantity)),
          limitPrice: formatAmount(parseAmount(row.limit_price)),
          reduceOnly: true,
          clientOrderId: `lim:${row.id}`,
        });
        await sql`
          UPDATE trade.futures_conditional_orders
          SET status = 'filled', result = ${sql.json({ restingOrderId: placed.orderId })}, updated_at = now()
          WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered'
        `;
      } catch (err) {
        await markFailed(row.id, key, err);
      }
      return;
    }
    try {
      await deps.closeQuantity(row.user_id, pos.id, {
        quantity: wholeLeg(row) ? parseAmount(pos.size) : parseAmount(row.quantity),
        clientCloseId: `cond:${row.id}`,
      });
      await sql`
        WITH done AS (
          UPDATE trade.futures_conditional_orders
          SET status = 'filled', updated_at = now()
          WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered'
          RETURNING *
        )
        UPDATE trade.futures_conditional_orders s
        SET status = 'cancelled', cancel_reason = 'linked', updated_at = now()
        FROM done f
        WHERE ${linkedSibling()} AND s.status = 'armed'
      `;
    } catch (err) {
      if (err instanceof FuturesError && (err.code === 'trade.position_not_found' || err.code === 'trade.position_not_open')) {
        await sql`
          UPDATE trade.futures_conditional_orders
          SET status = 'cancelled', cancel_reason = 'position_gone', updated_at = now()
          WHERE id = ${row.id} AND trigger_key = ${key} AND status = 'triggered'
        `;
        return;
      }
      await markFailed(row.id, key, err);
    }
  }

  async function recordEntryProtection(userId: string, raw: EntryProtectionInput): Promise<EntryProtectionView | null> {
    const takeProfit = optionalPrice('takeProfit', raw.takeProfit);
    const stopLoss = optionalPrice('stopLoss', raw.stopLoss);
    if (takeProfit == null && stopLoss == null) return null;
    if (raw.reduceOnly) {
      throw new FuturesError(
        'a take profit or stop loss is attached to an opening order; a reduce-only order closes, so it takes none',
        'trade.entry_protection_reduce_only',
        400,
      );
    }
    const [market] = await sql<{ id: string; symbol: string; kind: string }[]>`
      SELECT id, symbol, kind FROM trade.markets WHERE symbol = ${raw.symbol}
    `;
    if (!market) throw new FuturesError('market not found', 'trade.market_not_found', 404);
    if (market.kind !== 'futures') {
      throw new FuturesError('market is not a futures market', 'trade.conditional_market_not_futures', 400);
    }
    const hash = requestHash({
      entry: raw.clientOrderId,
      side: raw.side,
      takeProfit: takeProfit == null ? '' : formatAmount(takeProfit),
      stopLoss: stopLoss == null ? '' : formatAmount(stopLoss),
    });
    const conflict = () => new FuturesError('this clientOrderId names a different order', 'trade.client_order_id_conflict', 409);
    const read = async () => {
      const [row] = await sql<EntryRow[]>`
        SELECT e.*, m.symbol FROM trade.futures_entry_protection e JOIN trade.markets m ON m.id = e.market_id
        WHERE e.user_id = ${userId} AND e.market_id = ${market.id} AND e.client_order_id = ${raw.clientOrderId}
      `;
      return row;
    };
    const prior = await read();
    if (prior) {
      if (prior.request_hash !== hash) throw conflict();
      if (prior.status !== 'not_placed') return presentEntry(prior);
      await sql`
        UPDATE trade.futures_entry_protection SET status = 'waiting', updated_at = now()
        WHERE id = ${prior.id} AND status = 'not_placed'
      `;
      const again = await read();
      if (!again) throw conflict();
      return presentEntry(again);
    }
    const [placed] = await sql<{ id: string }[]>`
      SELECT id FROM trade.futures_orders
      WHERE user_id = ${userId} AND market_id = ${market.id} AND client_order_id = ${raw.clientOrderId}
    `;
    if (placed) throw conflict();
    if (!deps.triggerScheduled) throw new FuturesError(TRIGGER_OFF, 'trade.conditional_trigger_off', 503);
    const markRaw = await deps.publishedMark(market.id, market.symbol);
    if (markRaw == null) {
      throw new FuturesError('published mark is missing — protection is not priced from an invented mark', 'trade.mark_missing', 409);
    }
    const mark = parseAmount(markRaw);
    const positionSide = raw.side === 'buy' ? 'long' : 'short';
    if (takeProfit != null && !priceOnProtectionSide({ positionSide, leg: 'take_profit', mark, price: takeProfit })) {
      throw new FuturesError('takeProfit is on the wrong side of the mark', 'trade.protection_wrong_side', 400);
    }
    if (stopLoss != null && !priceOnProtectionSide({ positionSide, leg: 'stop_loss', mark, price: stopLoss })) {
      throw new FuturesError('stopLoss is on the wrong side of the mark', 'trade.protection_wrong_side', 400);
    }
    await sql`
      INSERT INTO trade.futures_entry_protection (
        id, user_id, market_id, client_order_id, side, take_profit, stop_loss, request_hash
      ) VALUES (
        ${randomUUID()}, ${userId}, ${market.id}, ${raw.clientOrderId}, ${raw.side},
        ${takeProfit == null ? null : formatAmount(takeProfit)},
        ${stopLoss == null ? null : formatAmount(stopLoss)},
        ${hash}
      )
      ON CONFLICT (user_id, market_id, client_order_id) DO NOTHING
    `;
    const row = await read();
    if (!row || row.request_hash !== hash) throw conflict();
    return presentEntry(row);
  }

  async function listEntryProtection(userId: string): Promise<EntryProtectionView[]> {
    const finished = deps.listFinishedLimit ?? LIST_FINISHED_LIMIT;
    const rows = await sql<EntryRow[]>`
      (SELECT e.*, m.symbol FROM trade.futures_entry_protection e JOIN trade.markets m ON m.id = e.market_id
        WHERE e.user_id = ${userId} AND e.status IN ('waiting', 'armed'))
      UNION ALL
      (SELECT e.*, m.symbol FROM trade.futures_entry_protection e JOIN trade.markets m ON m.id = e.market_id
        WHERE e.user_id = ${userId} AND e.status NOT IN ('waiting', 'armed')
        ORDER BY e.created_at DESC, e.id DESC LIMIT ${finished})
    `;
    return rows.sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id.localeCompare(a.id)).map(presentEntry);
  }

  async function armEntryProtection(): Promise<void> {
    const waitSeconds = (deps.entryOrderWaitMs ?? ENTRY_ORDER_WAIT_MS) / 1000;
    const due = await sql<{ id: string }[]>`
      SELECT e.id FROM trade.futures_entry_protection e
      LEFT JOIN trade.futures_orders o
        ON o.user_id = e.user_id AND o.market_id = e.market_id AND o.client_order_id = e.client_order_id
      WHERE e.status IN ('waiting', 'armed')
        AND (
          (o.id IS NULL AND e.updated_at < now() - make_interval(secs => ${waitSeconds}))
          OR o.filled_qty > e.armed_quantity
          OR o.status IN ('filled', 'refused', 'rejected', 'cancelled')
        )
      ORDER BY e.created_at, e.id
    `;
    let failure: unknown = null;
    for (const { id } of due) {
      try {
        await armEntry(id);
      } catch (err) {
        failure ??= err;
      }
    }
    if (failure !== null) throw failure;
  }

  async function armEntry(id: string): Promise<void> {
    const waitSeconds = (deps.entryOrderWaitMs ?? ENTRY_ORDER_WAIT_MS) / 1000;
    await sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL lock_timeout = ${LOCK_TIMEOUT_MS}`);
      const [entry] = await tx<(EntryRow & { overdue: boolean })[]>`
        SELECT e.*, m.symbol, e.updated_at < now() - make_interval(secs => ${waitSeconds}) AS overdue
        FROM trade.futures_entry_protection e JOIN trade.markets m ON m.id = e.market_id
        WHERE e.id = ${id} AND e.status IN ('waiting', 'armed')
        FOR UPDATE OF e
      `;
      if (!entry) return;
      const [order] = await tx<{ status: string; qty: string; filled_qty: string; engine_filled_qty: string | null }[]>`
        SELECT status, qty, filled_qty, engine_filled_qty FROM trade.futures_orders
        WHERE user_id = ${entry.user_id} AND market_id = ${entry.market_id} AND client_order_id = ${entry.client_order_id}
      `;
      if (!order) {
        if (entry.overdue) {
          await tx`
            UPDATE trade.futures_entry_protection SET status = 'not_placed', updated_at = now() WHERE id = ${entry.id}
          `;
        }
        return;
      }
      const settled = parseAmount(order.filled_qty);
      const engine =
        order.status === 'filled' ? parseAmount(order.qty) : order.engine_filled_qty == null ? null : parseAmount(order.engine_filled_qty);
      const over =
        order.status === 'filled' ||
        order.status === 'refused' ||
        order.status === 'rejected' ||
        (order.status === 'cancelled' && engine != null && settled >= engine);
      const dealt = parseAmount(entry.armed_quantity);
      const finalStatus = (): EntryProtectionStatus => (entry.position_id != null ? 'done' : settled === 0n ? 'not_filled' : 'no_position');
      const save = async (fields: {
        status: EntryProtectionStatus;
        dealt: Amount;
        positionId: string | null;
        earlier: Amount;
        generation?: number;
      }) => {
        await tx`
          UPDATE trade.futures_entry_protection
          SET status = ${fields.status}, armed_quantity = ${formatAmount(fields.dealt)}, position_id = ${fields.positionId},
              earlier_quantity = ${formatAmount(fields.earlier)}, generation = ${fields.generation ?? entry.generation},
              updated_at = now()
          WHERE id = ${entry.id}
        `;
      };
      const earlierNow = parseAmount(entry.earlier_quantity);
      if (settled <= dealt) {
        if (over) await save({ status: finalStatus(), dealt, positionId: entry.position_id, earlier: earlierNow });
        return;
      }
      const positionSide = entry.side === 'buy' ? 'long' : 'short';
      const [pos] = await tx<{ id: string; size: string }[]>`
        SELECT id, size FROM trade.positions
        WHERE user_id = ${entry.user_id} AND market_id = ${entry.market_id} AND side = ${positionSide} AND status = 'open'
        FOR UPDATE
      `;
      if (!pos) {
        await save({ status: over ? finalStatus() : entry.status, dealt: settled, positionId: entry.position_id, earlier: earlierNow });
        return;
      }
      const legIds = (generation: number) => ({
        tp: entryLegId(pos.id, entry.client_order_id, generation, 'tp'),
        sl: entryLegId(pos.id, entry.client_order_id, generation, 'sl'),
      });
      const legRows = (ids: { tp: string; sl: string }) => tx<
        { client_order_id: string; status: string; cancel_reason: string | null; request_hash: string }[]
      >`
        SELECT client_order_id, status, cancel_reason, request_hash FROM trade.futures_conditional_orders
        WHERE user_id = ${entry.user_id} AND client_order_id IN (${ids.tp}, ${ids.sl})
      `;
      let earlier = entry.position_id === pos.id ? earlierNow : dealt;
      let generation = entry.generation;
      let ids = legIds(generation);
      let existing = await legRows(ids);
      if (entry.position_id === pos.id) {
        const fired = existing.some(
          (r) => r.status === 'filled' || r.status === 'failed' || (r.status === 'cancelled' && r.cancel_reason === 'linked'),
        );
        const live = existing.some((r) => r.status === 'armed' || r.status === 'triggered');
        const traders = existing.some(
          (r) => r.status === 'cancelled' && (r.cancel_reason === 'cancelled' || r.cancel_reason === 'replaced'),
        );
        if (fired && !live && !traders) {
          generation += 1;
          earlier = dealt;
          ids = legIds(generation);
          existing = await legRows(ids);
        }
      }
      const size = parseAmount(pos.size);
      const ours = settled - earlier;
      const quantity = ours < size ? ours : size;
      const side = closingSide(positionSide);
      const legs: Array<{ attachment: AttachmentLeg; kind: ConditionalKind; price: string | null; clientOrderId: string }> = [
        { attachment: 'take_profit', kind: 'take_profit', price: entry.take_profit, clientOrderId: ids.tp },
        { attachment: 'stop_loss', kind: 'stop_market', price: entry.stop_loss, clientOrderId: ids.sl },
      ];
      for (const leg of legs) {
        if (leg.price == null) continue;
        const found = existing.find((r) => r.client_order_id === leg.clientOrderId);
        if (!found) {
          await insertOrder(tx, {
            userId: entry.user_id,
            marketId: entry.market_id,
            symbol: entry.symbol,
            positionId: pos.id,
            clientOrderId: leg.clientOrderId,
            kind: leg.kind,
            side,
            quantity,
            triggerPrice: parseAmount(leg.price),
            limitPrice: null,
            trailingDistance: null,
            trailExtreme: null,
            attachment: leg.attachment,
            partLeg: true,
            requestHash: entry.request_hash,
          });
        } else if (found.status === 'armed' && found.request_hash === entry.request_hash) {
          await tx`
            UPDATE trade.futures_conditional_orders
            SET quantity = ${formatAmount(quantity)}, updated_at = now()
            WHERE user_id = ${entry.user_id} AND client_order_id = ${leg.clientOrderId} AND status = 'armed'
              AND quantity < ${formatAmount(quantity)}::numeric
          `;
        }
      }
      await save({ status: over ? 'done' : 'armed', dealt: settled, positionId: pos.id, earlier, generation });
    });
  }

  async function evaluate(input: { enabled: boolean }): Promise<{ fired: number }> {
    if (input.enabled !== true) return { fired: 0 };
    let failure: unknown = null;
    try {
      await armEntryProtection();
    } catch (err) {
      failure ??= err;
    }
    const work = async (row: OrderRow) => {
      try {
        await executeClaimed(row);
      } catch (err) {
        failure ??= err;
      }
    };
    if (deps.placeReduce) {
      const fired = await sql<OrderRow[]>`
        SELECT o.*, m.symbol
        FROM trade.futures_conditional_orders o
        JOIN trade.markets m ON m.id = o.market_id
        WHERE o.status = 'triggered' AND o.trigger_key = 'book:' || o.id::text
        ORDER BY o.updated_at, o.id
      `;
      for (const row of fired) await work(row);
    }
    const rows = await sql<OrderRow[]>`
      SELECT o.*, m.symbol
      FROM trade.futures_conditional_orders o
      JOIN trade.markets m ON m.id = o.market_id
      WHERE o.status = 'armed'
        -- A pre-liquidation stop's close order rests here to be seen and claimed, but only its own tick fires it: that
        -- tick moves its trigger with the margin first, so a trigger left over from before a margin change never fires.
        AND NOT starts_with(o.client_order_id, ${RISK_STOP_CLIENT_PREFIX})
      ORDER BY o.created_at, o.id
    `;
    let fired = 0;
    const prices = new Map<string, string | null>();
    for (const row of rows) {
      if (row.position_id != null) {
        const [pos] = await sql<{ status: string }[]>`
          SELECT status FROM trade.positions
          WHERE id = ${row.position_id} AND user_id = ${row.user_id}
        `;
        if (!pos || pos.status !== 'open') {
          await sql`
            UPDATE trade.futures_conditional_orders
            SET status = 'cancelled', cancel_reason = 'position_gone', updated_at = now()
            WHERE id = ${row.id} AND status = 'armed'
          `;
          continue;
        }
      }
      const source: TriggerSource = row.trigger_source ?? 'mark';
      const priceKey = `${source}:${row.market_id}`;
      if (!prices.has(priceKey)) prices.set(priceKey, await sourcePrice(source, row.market_id, row.symbol));
      const priceRaw = prices.get(priceKey);
      if (priceRaw == null) continue;
      const price = parseAmount(priceRaw);
      let trigger = row.trigger_price == null ? null : parseAmount(row.trigger_price);
      if (row.kind === 'trailing_stop') {
        if (row.trail_extreme == null || row.trailing_distance == null) continue;
        const trailed = nextTrail({
          side: row.side,
          extreme: parseAmount(row.trail_extreme),
          mark: price,
          distance: parseAmount(row.trailing_distance),
        });
        if (trailed.trigger <= 0n) continue;
        if (trailed.moved) {
          await sql`
            UPDATE trade.futures_conditional_orders
            SET trail_extreme = ${formatAmount(trailed.extreme)},
                trigger_price = ${formatAmount(trailed.trigger)},
                updated_at = now()
            WHERE id = ${row.id} AND status = 'armed'
              AND (
                (${row.side} = 'sell' AND trail_extreme < ${formatAmount(trailed.extreme)}::numeric)
                OR (${row.side} = 'buy' AND trail_extreme > ${formatAmount(trailed.extreme)}::numeric)
              )
          `;
        }
        trigger = trailed.trigger;
      }
      if (trigger == null || !triggerCrossed({ kind: row.kind, side: row.side, mark: price, trigger })) continue;
      const key = deps.placeReduce ? bookKey(row.id) : `fire:${row.id}`;
      const claimed = await sql.begin(async (tx) => {
        if (row.part_leg) {
          const pair = `trade.conditional-pair:${row.user_id}:${row.position_id}:${row.client_order_id.slice(0, -3)}`;
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 0))`;
        }
        return tx<{ id: string }[]>`
          UPDATE trade.futures_conditional_orders
          SET status = 'triggered', trigger_key = ${key}, updated_at = now()
          WHERE id = ${row.id} AND status = 'armed' AND trigger_key IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM trade.futures_conditional_orders s, trade.futures_conditional_orders f
              WHERE f.id = ${row.id} AND ${linkedSibling(tx)} AND s.status = 'triggered'
            )
          RETURNING id
        `;
      });
      if (claimed.length === 0) continue;
      fired += 1;
      await work(row);
    }
    if (failure != null) throw failure;
    return { fired };
  }

  async function fireRiskStop(input: {
    userId: string;
    marketId: string;
    positionId: string;
    side: ConditionalSide;
    quantity: Amount;
    mark: Amount | null;
    clientOrderId: string;
  }): Promise<ConditionalOrderView> {
    if (!deps.placeReduce) {
      throw new FuturesError(
        'a pre-liquidation stop closes through the book, and futures orders are not going through the book',
        'trade.risk_stop_book_off',
        503,
      );
    }
    const resting = await findByClient(input.userId, input.clientOrderId);
    if (resting) {
      if (resting.status === 'armed') {
        const claimed = await sql<{ id: string }[]>`
          UPDATE trade.futures_conditional_orders
          SET status = 'triggered', trigger_key = ${bookKey(resting.id)}, quantity = ${formatAmount(input.quantity)},
              trigger_price = COALESCE(${input.mark == null ? null : formatAmount(input.mark)}, trigger_price), updated_at = now()
          WHERE id = ${resting.id} AND status = 'armed' AND trigger_key IS NULL
          RETURNING id
        `;
        const row = claimed.length === 1 ? await findByClient(input.userId, input.clientOrderId) : null;
        if (row && row.status === 'triggered' && row.trigger_key === bookKey(row.id)) await executeClaimed(row);
      }
      const after = await findByClient(input.userId, input.clientOrderId);
      return present(after ?? resting);
    }
    const id = randomUUID();
    const inserted = await sql<{ id: string }[]>`
      INSERT INTO trade.futures_conditional_orders (
        id, user_id, market_id, position_id, client_order_id, kind, side, quantity, trigger_price,
        trigger_source, reduce_only, attachment, part_leg, status, trigger_key, request_hash
      ) VALUES (
        ${id}, ${input.userId}, ${input.marketId}, ${input.positionId}, ${input.clientOrderId}, 'stop_market', ${input.side},
        ${formatAmount(input.quantity)}, ${input.mark == null ? null : formatAmount(input.mark)},
        'mark', true, null, false, 'triggered', ${bookKey(id)}, ${`risk-stop:${input.clientOrderId}`}
      )
      ON CONFLICT ON CONSTRAINT futures_conditional_orders_user_client_uq DO NOTHING
      RETURNING id
    `;
    const row = await findByClient(input.userId, input.clientOrderId);
    if (!row) throw new FuturesError('the pre-liquidation stop order was not written', 'trade.risk_stop_unavailable', 503);
    if (inserted.length === 1 && row.status === 'triggered' && row.trigger_key === bookKey(row.id)) await executeClaimed(row);
    const after = await findByClient(input.userId, input.clientOrderId);
    return present(after ?? row);
  }

  async function syncRiskStop(input: {
    userId: string;
    marketId: string;
    positionId: string;
    clientOrderId: string | null;
    side: ConditionalSide;
    quantity: Amount;
    triggerPrice: Amount | null;
    cancelReason: string;
  }): Promise<ConditionalOrderView | null> {
    const prefix = `${RISK_STOP_CLIENT_PREFIX}${input.positionId}:`;
    const stillStands = sql`EXISTS (
      SELECT 1 FROM trade.futures_risk_stops s
      WHERE s.position_id = ${input.positionId} AND s.user_id = ${input.userId}
        AND ${
          input.clientOrderId == null
            ? sql`s.status <> 'armed'`
            : sql`s.status = 'armed' AND s.close_client_order_id = ${input.clientOrderId}`
        }
    )`;
    const [current] = await sql<{ close_client_order_id: string | null; status: string }[]>`
      SELECT close_client_order_id, status FROM trade.futures_risk_stops
      WHERE position_id = ${input.positionId} AND user_id = ${input.userId}
    `;
    const stands =
      input.clientOrderId == null
        ? !current || current.status !== 'armed'
        : current?.status === 'armed' && current.close_client_order_id === input.clientOrderId;
    if (!stands) return input.clientOrderId == null ? null : getByClientId(input.userId, input.clientOrderId);
    await sql`
      UPDATE trade.futures_conditional_orders
      SET status = 'cancelled', cancel_reason = ${input.cancelReason}, updated_at = now()
      WHERE user_id = ${input.userId} AND position_id = ${input.positionId} AND status = 'armed'
        AND starts_with(client_order_id, ${prefix})
        AND client_order_id IS DISTINCT FROM ${input.clientOrderId}
        AND (${stillStands} OR NOT EXISTS (
          SELECT 1 FROM trade.futures_risk_stops s WHERE s.position_id = ${input.positionId} AND s.user_id = ${input.userId}
        ))
    `;
    if (input.clientOrderId == null) return null;
    const existing = await findByClient(input.userId, input.clientOrderId);
    if (!existing) {
      if (input.triggerPrice == null || input.quantity <= 0n) return null;
      await sql`
        INSERT INTO trade.futures_conditional_orders (
          id, user_id, market_id, position_id, client_order_id, kind, side, quantity, trigger_price,
          trigger_source, reduce_only, attachment, part_leg, status, request_hash
        )
        SELECT
          ${randomUUID()}, ${input.userId}, ${input.marketId}, ${input.positionId}, ${input.clientOrderId}, 'stop_market',
          ${input.side}, ${formatAmount(input.quantity)}, ${formatAmount(input.triggerPrice)},
          'mark', true, null, false, 'armed', ${`${RISK_STOP_CLIENT_PREFIX}${input.clientOrderId}`}
        WHERE ${stillStands}
        ON CONFLICT ON CONSTRAINT futures_conditional_orders_user_client_uq DO NOTHING
      `;
    } else if (existing.status === 'armed' && input.quantity > 0n) {
      const price = input.triggerPrice == null ? null : formatAmount(input.triggerPrice);
      const qty = formatAmount(input.quantity);
      const was = existing.trigger_price == null ? null : parseAmount(existing.trigger_price);
      if (was !== input.triggerPrice || parseAmount(existing.quantity) !== input.quantity) {
        await sql`
          UPDATE trade.futures_conditional_orders
          SET trigger_price = ${price}, quantity = ${qty}, updated_at = now()
          WHERE id = ${existing.id} AND status = 'armed' AND trigger_key IS NULL
        `;
      }
    }
    const row = await findByClient(input.userId, input.clientOrderId);
    return row ? present(row) : null;
  }

  async function getByClientId(userId: string, clientOrderId: string): Promise<ConditionalOrderView | null> {
    const row = await findByClient(userId, clientOrderId);
    return row ? present(row) : null;
  }

  async function placeResting(): Promise<never> {
    return refuseFuturesRestingLimit({
      userId: '',
      market: '',
      side: 'sell',
      quantity: '0',
      limitPrice: '0',
      reduceOnly: true,
      clientOrderId: 'unsupported',
    });
  }

  return {
    create,
    list,
    get,
    cancel,
    replaceProtection,
    recordEntryProtection,
    listEntryProtection,
    evaluate,
    fireRiskStop,
    syncRiskStop,
    getByClientId,
    placeResting,
  };
}

export type ConditionalOrderService = ReturnType<typeof createConditionalOrderService>;
