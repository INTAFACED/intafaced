import type { Principal } from '@intafaced/auth';
import { ZERO, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { TradeError } from './types.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import { carriedPlacementBody, withoutCarriedBody } from './placement-extras.js';
import { orderIdFor } from './ids.js';
import { isEngineStpMode } from './placement-options.js';
import { captureAlgoPlaceGrant, parseAlgoPlaceGrant, principalFromAlgoGrant } from '../algo/durable-principal.js';

export type BracketLeg = {
  readonly price?: string;
  readonly stopPrice: string;
};

export type PlaceWithBracket = PlaceOrderInput & {
  bracket?: boolean;
  takeProfit?: Amount | BracketLeg | string | null;
  stopLoss?: Amount | BracketLeg | string | null;
  oto?: boolean;
  close?: Amount | BracketLeg | string | null;
};

export type ExitKind = 'bracket' | 'oto';

function clientKey(rec: Readonly<Record<string, unknown>>): string | null {
  return typeof rec.clientOrderId === 'string' && rec.clientOrderId.length > 0 ? rec.clientOrderId : null;
}

function refuseIeee(field: string): never {
  throw new TradeError(`${field} is a JSON number — decimal string required`, 'trade.ieee_money');
}

function asLeg(raw: unknown): BracketLeg | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') refuseIeee('stopPrice');
  if (typeof raw === 'string') {
    const stopPrice = raw.trim();
    return stopPrice.length > 0 ? { stopPrice } : null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.stopPrice === 'number' || typeof rec.price === 'number') refuseIeee('stopPrice');
  const stop = typeof rec.stopPrice === 'string' ? rec.stopPrice : typeof rec.price === 'string' ? rec.price : '';
  if (stop.length === 0) return null;
  const leg: BracketLeg = { stopPrice: stop };
  if (typeof rec.price === 'string' && rec.price.length > 0) return { ...leg, price: rec.price };
  return leg;
}

function triggerOf(raw: unknown): Amount | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'bigint') return raw <= ZERO ? null : (raw as Amount);
  const leg = asLeg(raw);
  if (!leg) return null;
  try {
    const qty = parseAmount(leg.stopPrice);
    if (qty <= ZERO) return null;
    return qty;
  } catch {
    return null;
  }
}

export function wantsBracket(rec: { readonly bracket?: boolean }): boolean {
  return rec.bracket === true;
}

export function wantsOto(rec: { readonly oto?: boolean }): boolean {
  return rec.oto === true;
}

function readEntry(order: { readonly type?: string; readonly price?: Amount | null }): Amount | null {
  if (order.type === 'market') return null;
  if (order.price === undefined || order.price === null || order.price <= ZERO) return null;
  return order.price;
}

export function entryRefuse(order: { readonly type?: string; readonly price?: Amount | null }, name = 'a bracket'): TradeError | null {
  if (order.type === 'market') return null;
  if (readEntry(order) !== null) return null;
  return new TradeError(`${name} entry is missing; trade does not invent a trigger`, 'trade.missing_price');
}

export function takeProfitRefuse(takeProfit: Amount | null): TradeError | null {
  if (takeProfit !== null) return null;
  return new TradeError('a bracket take-profit is missing; trade does not invent a trigger', 'trade.missing_stop_price');
}

export function stopLossRefuse(stopLoss: Amount | null): TradeError | null {
  if (stopLoss !== null) return null;
  return new TradeError('a bracket stop-loss is missing; trade does not invent a trigger', 'trade.missing_stop_price');
}

export function readBracketFromBody(
  rec: Readonly<Record<string, unknown>>,
): { kind: 'bracket'; takeProfit: BracketLeg; stopLoss: BracketLeg } | { kind: 'oto'; close: BracketLeg } | null {
  if (rec.bracket !== true && rec.oto !== true) return null;
  if (rec.bracket === true && rec.oto === true) {
    throw new TradeError('an order is a bracket or an OTO, not both', 'trade.order_type_unsupported');
  }
  if (!clientKey(rec)) {
    throw new TradeError('clientOrderId is required (1–64 chars) so a retry cannot open a second hold', 'trade.client_order_id_required');
  }
  if (rec.oto === true) {
    const close = rec.close;
    if (close !== null && typeof close === 'object' && !Array.isArray(close) && Object.hasOwn(close, 'stopPrice')) {
      throw new TradeError('an OTO close is a limit price; a stop close is a bracket stop-loss', 'trade.order_type_unsupported');
    }
    return { kind: 'oto', close: asLeg(close) ?? { stopPrice: '' } };
  }
  return {
    kind: 'bracket',
    takeProfit: asLeg(rec.takeProfit) ?? { stopPrice: '' },
    stopLoss: asLeg(rec.stopLoss) ?? { stopPrice: '' },
  };
}

export function bindBracket(input: PlaceOrderInput): PlaceWithBracket {
  const extra = input as PlaceWithBracket;
  if (wantsBracket(extra) || wantsOto(extra)) return extra;
  const body = carriedPlacementBody(extra);
  const stashed = body === null ? null : readBracketFromBody(body);
  if (!stashed) return extra;
  if (stashed.kind === 'oto') return { ...extra, oto: true, close: stashed.close };
  return { ...extra, bracket: true, takeProfit: stashed.takeProfit, stopLoss: stashed.stopLoss };
}

type BracketHost = {
  sql: import('postgres').Sql;
  placeOrder: (
    principal: Principal,
    input: PlaceOrderInput,
  ) => Promise<{ id: string; status: string; filledQty: bigint; marketId: string }>;
  requireMarket: (input: {
    symbol?: string;
    marketId?: string;
  }) => Promise<{ id: string; baseAsset: string; lotSize: Amount; tickSize: Amount }>;
  marketById: (id: string) => Promise<{ id: string; baseAsset: string; lotSize: Amount } | null>;
  cancelOrder: (principal: Principal, orderId: string) => Promise<{ status: string }>;
  now: () => Date;
};

function hostOf(service: TradeService): BracketHost {
  return {
    sql: service['sql'],
    placeOrder: (principal, input) => service.placeOrder(principal, input),
    requireMarket: (input) => service['requireMarket'](input),
    marketById: (id) => service.marketById(id),
    cancelOrder: (principal, orderId) => service.cancelOrder(principal, orderId),
    now: () => service['now'](),
  };
}

export interface BracketSweepResult {
  readonly examined: number;
  readonly placed: number;
  readonly cancelledEntries: number;
  readonly unavailable: number;
  readonly failed: number;
}

function exitClientOrderId(entryId: string): string {
  return `bracket:${entryId}:exit`;
}

export function otoCloseClientOrderId(entryId: string): string {
  return `oto:${entryId}:close`;
}

async function writeIntent(
  host: BracketHost,
  entryId: string,
  userId: string,
  kind: ExitKind,
  takeProfit: Amount,
  stopLoss: Amount | null,
  grant: { claims: ReturnType<typeof captureAlgoPlaceGrant>; expiresAt: Date } | null,
): Promise<void> {
  await host.sql`
    INSERT INTO trade.order_bracket_intent (order_id, user_id, kind, take_profit, stop_loss, grant_claims, grant_expires_at)
    VALUES (${entryId}, ${userId}, ${kind}, ${formatAmount(takeProfit)}::numeric,
            ${stopLoss === null ? null : formatAmount(stopLoss)}::numeric,
            ${grant ? host.sql.json(grant.claims as never) : null}, ${grant ? grant.expiresAt : null})
    ON CONFLICT (order_id) DO NOTHING
  `;
  const rows = await host.sql<Array<{ kind: string; take_profit: string; stop_loss: string | null }>>`
    SELECT kind, take_profit::text, stop_loss::text FROM trade.order_bracket_intent WHERE order_id = ${entryId}
  `;
  const stored = rows[0];
  const sameStop = stored?.stop_loss == null ? stopLoss === null : stopLoss !== null && parseAmount(stored.stop_loss) === stopLoss;
  const named = (k: string | undefined) => (k === 'oto' ? 'an OTO' : 'a bracket');
  if (!stored || stored.kind !== kind) {
    throw new TradeError(`clientOrderId was already used for ${named(stored?.kind)}, not ${named(kind)}`, 'trade.client_order_id_conflict');
  }
  if (parseAmount(stored.take_profit) !== takeProfit || !sameStop) {
    throw new TradeError(
      `clientOrderId was already used for ${named(stored.kind)} with different exit prices`,
      'trade.client_order_id_conflict',
    );
  }
}

const PLAIN_ENTRY_FIELDS = new Set([
  'symbol',
  'marketId',
  'side',
  'type',
  'qty',
  'price',
  'tif',
  'clientOrderId',
  'subAccountId',
  'maxProtectionPrice',
  'minProtectionPrice',
  'bracket',
  'takeProfit',
  'stopLoss',
  'oto',
  'close',
]);

const PLAIN_BODY_FIELDS = new Set([
  'symbol',
  'marketId',
  'side',
  'type',
  'amount',
  'qty',
  'price',
  'timeInForce',
  'tif',
  'clientOrderId',
  'subAccountId',
  'maxProtectionPrice',
  'minProtectionPrice',
  'bracket',
  'takeProfit',
  'stopLoss',
  'oto',
  'close',
]);

function firstExtra(rec: object, allowed: ReadonlySet<string>): string | null {
  for (const [key, value] of Object.entries(rec)) {
    if (allowed.has(key)) continue;
    if (value === undefined || value === null || value === false) continue;
    if (key === 'stpMode' && isEngineStpMode(value)) continue;
    return key;
  }
  return null;
}

function deferredEntryField(input: PlaceOrderInput): string | null {
  if (input.type !== 'market' && input.type !== 'limit') return `type ${String(input.type)}`;
  const own = firstExtra(input, PLAIN_ENTRY_FIELDS);
  if (own !== null) return own;
  const body = carriedPlacementBody(input);
  if (body === null) return null;
  if (body.type !== undefined && body.type !== 'market' && body.type !== 'limit') return `type ${String(body.type)}`;
  return firstExtra(body, PLAIN_BODY_FIELDS);
}

async function placeBracketExit(
  service: TradeService,
  principal: Principal,
  entryId: string,
  market: { id: string; baseAsset: string; lotSize: Amount },
  takeProfit: Amount,
  stopLoss: Amount | null,
): Promise<boolean> {
  const host = hostOf(service);
  const done = await host.sql<Array<{ exit_order_id: string | null }>>`
    SELECT exit_order_id FROM trade.order_bracket_intent WHERE order_id = ${entryId}
  `;
  if (done[0]?.exit_order_id) return true;

  const got = await host.sql<Array<{ qty: string; fee: string }>>`
    SELECT COALESCE(SUM(qty), 0)::text AS qty,
           COALESCE(SUM(CASE WHEN fee_asset = ${market.baseAsset} THEN fee_amount ELSE 0 END), 0)::text AS fee
      FROM trade.fills WHERE order_id = ${entryId}
  `;
  const received = parseAmount(got[0]?.qty ?? '0') - parseAmount(got[0]?.fee ?? '0');
  const qty = received - (received % market.lotSize);
  if (qty <= ZERO) return false;

  try {
    const exit = await service.placeOrder(
      principal,
      stopLoss === null
        ? ({
            marketId: market.id,
            side: 'sell',
            type: 'limit',
            qty,
            price: takeProfit,
            tif: 'GTC',
            clientOrderId: otoCloseClientOrderId(entryId),
          } as PlaceOrderInput)
        : ({
            marketId: market.id,
            side: 'sell',
            type: 'limit',
            qty,
            price: takeProfit,
            clientOrderId: exitClientOrderId(entryId),
            oco: true,
            takeProfit: { stopPrice: formatAmount(takeProfit) },
            stopLoss: { stopPrice: formatAmount(stopLoss) },
          } as PlaceOrderInput),
    );
    if (exit.status !== 'open' && exit.status !== 'filled') {
      throw new Error(`the ${stopLoss === null ? 'close' : 'exit'} ${exit.id} is ${exit.status}, not on the book`);
    }
    await host.sql`UPDATE trade.order_bracket_intent SET exit_order_id = ${exit.id} WHERE order_id = ${entryId}`;
    return true;
  } catch (err) {
    const what = stopLoss === null ? 'OTO entry' : 'bracket entry';
    const leg = stopLoss === null ? 'close' : 'exit';
    throw new TradeError(
      `the ${what} ${entryId} filled but its ${leg} could not be placed (${err instanceof Error ? err.message : String(err)}); retry the same request to place it`,
      'trade.bracket_exit_failed',
    );
  }
}

async function closeGrant(host: BracketHost, entryId: string): Promise<void> {
  await host.sql`
    UPDATE trade.order_bracket_intent SET grant_claims = NULL, grant_expires_at = NULL
     WHERE order_id = ${entryId} AND exit_order_id IS NULL
  `;
}

type IntentRow = {
  order_id: string;
  user_id: string;
  market_id: string;
  status: string;
  take_profit: string;
  stop_loss: string | null;
  grant_claims: unknown;
  grant_expires_at: Date;
};

async function settleIntent(
  service: TradeService,
  row: IntentRow,
  mode: 'sweep' | 'fill',
): Promise<{ readonly placed: boolean; readonly cancelled: boolean; readonly unavailable: boolean }> {
  const host = hostOf(service);
  const now = host.now();
  const grant = parseAlgoPlaceGrant(row.grant_claims);
  let principal: Principal | null = null;
  if (grant) {
    try {
      principal = principalFromAlgoGrant({ userId: row.user_id, grant, expiresAt: new Date(row.grant_expires_at), now });
    } catch {
      principal = null;
    }
  }
  if (principal === null) {
    if (mode === 'fill') return { placed: false, cancelled: false, unavailable: false };
    await closeGrant(host, row.order_id);
    return { placed: false, cancelled: false, unavailable: true };
  }
  let cancelled = false;
  if (row.status === 'open' || row.status === 'pending') {
    if (mode === 'fill') return { placed: false, cancelled: false, unavailable: false };
    const after = await host.cancelOrder(principal, row.order_id);
    if (after.status === 'open' || after.status === 'pending') return { placed: false, cancelled: false, unavailable: false };
    cancelled = true;
  }
  const market = await host.marketById(row.market_id);
  if (!market) return { placed: false, cancelled, unavailable: false };
  const stopLoss = row.stop_loss === null ? null : parseAmount(row.stop_loss);
  if (await placeBracketExit(service, principal, row.order_id, market, parseAmount(row.take_profit), stopLoss)) {
    return { placed: true, cancelled, unavailable: false };
  }
  await closeGrant(host, row.order_id);
  return { placed: false, cancelled, unavailable: false };
}

async function sweepBracketExits(service: TradeService, graceMs: number, limit = 50): Promise<BracketSweepResult> {
  const host = hostOf(service);
  let examined = 0;
  let placed = 0;
  let cancelledEntries = 0;
  let unavailable = 0;
  let failed = 0;
  let cursor = '00000000-0000-0000-0000-000000000000';
  const horizon = new Date(host.now().getTime() + graceMs);
  for (;;) {
    const rows = await host.sql<IntentRow[]>`
      SELECT i.order_id, i.user_id, o.market_id, o.status, i.take_profit::text, i.stop_loss::text, i.grant_claims, i.grant_expires_at
        FROM trade.order_bracket_intent i
        JOIN trade.orders o ON o.id = i.order_id
       WHERE i.exit_order_id IS NULL AND i.grant_claims IS NOT NULL
         AND i.order_id > ${cursor}
         AND o.status NOT IN ('recovery_required', 'hold_unknown')
         AND (o.status NOT IN ('open', 'pending') OR i.grant_expires_at <= ${horizon})
       ORDER BY i.order_id
       LIMIT ${limit}
    `;
    for (const row of rows) {
      cursor = row.order_id;
      examined += 1;
      try {
        const outcome = await settleIntent(service, row, 'sweep');
        if (outcome.unavailable) unavailable += 1;
        if (outcome.cancelled) cancelledEntries += 1;
        if (outcome.placed) placed += 1;
      } catch {
        failed += 1;
      }
    }
    if (rows.length < limit) break;
  }
  return { examined, placed, cancelledEntries, unavailable, failed };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function placeExitsAfterFills(service: TradeService, orderIds: readonly string[]): Promise<void> {
  const ids = [...new Set(orderIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return;
  const host = hostOf(service);
  try {
    const rows = await host.sql<IntentRow[]>`
      SELECT i.order_id, i.user_id, o.market_id, o.status, i.take_profit::text, i.stop_loss::text, i.grant_claims, i.grant_expires_at
        FROM trade.order_bracket_intent i
        JOIN trade.orders o ON o.id = i.order_id
       WHERE i.order_id IN ${host.sql(ids)}
         AND i.exit_order_id IS NULL AND i.grant_claims IS NOT NULL
         AND o.status NOT IN ('open', 'pending', 'recovery_required', 'hold_unknown')
    `;
    for (const row of rows) {
      try {
        await settleIntent(service, row, 'fill');
      } catch {
      }
    }
  } catch {
  }
}

export function withBracketPlace(Base: typeof TradeService): typeof TradeService {
  return class BracketPlace extends Base {
    sweepBracketExits(graceMs: number, limit?: number) {
      return sweepBracketExits(this, graceMs, limit);
    }

    override async settleOutcome(
      market: Parameters<TradeService['settleOutcome']>[0],
      fills: Parameters<TradeService['settleOutcome']>[1],
      cancellations: Parameters<TradeService['settleOutcome']>[2],
    ): ReturnType<TradeService['settleOutcome']> {
      await super.settleOutcome(market, fills, cancellations);
      if (fills.length > 0)
        await placeExitsAfterFills(
          this,
          fills.flatMap((fill) => [fill.makerOrderId, fill.takerOrderId]),
        );
    }

    override async settleFillEvent(input: Parameters<TradeService['settleFillEvent']>[0]): ReturnType<TradeService['settleFillEvent']> {
      await super.settleFillEvent(input);
      await placeExitsAfterFills(this, [input.makerOrderId, input.takerOrderId]);
    }

    override async replaceOrder(
      principal: Principal,
      originalOrderId: string,
      input: PlaceOrderInput,
    ): ReturnType<TradeService['replaceOrder']> {
      if (UUID.test(originalOrderId)) {
        const host = hostOf(this);
        const [pending] = await host.sql<Array<{ kind: string }>>`
        SELECT kind FROM trade.order_bracket_intent WHERE order_id = ${originalOrderId} AND user_id = ${principal.userId} AND exit_order_id IS NULL
      `;
        if (pending) {
          throw new TradeError(
            `${pending.kind === 'oto' ? 'an OTO' : 'a bracket'} entry carries an exit that is placed when it fills; cancel it and place it again`,
            'trade.order_type_unsupported',
          );
        }
      }
      return super.replaceOrder(principal, originalOrderId, input);
    }

    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const bound = bindBracket(input);
      const oto = wantsOto(bound);
      if (!wantsBracket(bound) && !oto) return super.placeOrder(principal, bound);
      const kind: ExitKind = oto ? 'oto' : 'bracket';
      const name = oto ? 'an OTO' : 'a bracket';
      const missingEntry = entryRefuse(bound, name);
      if (missingEntry) throw missingEntry;
      if (oto && bound.type !== 'limit') {
        throw new TradeError('an OTO entry is a limit buy: its close is judged against the entry price', 'trade.order_type_unsupported');
      }
      const takeProfit = triggerOf(oto ? bound.close : bound.takeProfit);
      if (oto && takeProfit === null) {
        throw new TradeError('an OTO close price is missing; trade does not invent one', 'trade.missing_price');
      }
      const missingTp = takeProfitRefuse(takeProfit);
      if (missingTp) throw missingTp;
      const stopLoss = oto ? null : triggerOf(bound.stopLoss);
      const missingSl = oto ? null : stopLossRefuse(stopLoss);
      if (missingSl) throw missingSl;
      if (bound.side !== 'buy') {
        throw new TradeError(`${name} entry must be a buy for now`, 'trade.order_type_unsupported');
      }
      const deferred = deferredEntryField(bound);
      if (deferred !== null) {
        throw new TradeError(
          `${name} entry must resolve inside the request or rest as a plain limit: ${deferred} defers or conditions execution`,
          'trade.order_type_unsupported',
        );
      }
      const resting = bound.type === 'limit' && bound.tif !== 'IOC' && bound.tif !== 'FOK';
      if (resting) {
        if (!principal.scopes.includes('trade:write')) {
          throw new TradeError(
            `a resting ${oto ? 'OTO' : 'bracket'} entry needs trade:write to store a place grant`,
            'trade.order_type_unsupported',
          );
        }
        if (!(principal.expiresAt instanceof Date) || principal.expiresAt.getTime() <= hostOf(this).now().getTime()) {
          throw new TradeError(
            `a resting ${oto ? 'OTO' : 'bracket'} entry needs a credential with a known, future expiry to store a place grant`,
            'trade.order_type_unsupported',
          );
        }
      }
      if (stopLoss !== null && (takeProfit as Amount) <= stopLoss) {
        throw new TradeError('a bracket take-profit must be above its stop-loss', 'trade.invalid_price');
      }
      const entryPrice = readEntry(bound);
      if (oto && entryPrice !== null && (takeProfit as Amount) <= entryPrice) {
        throw new TradeError('an OTO close must be above its entry price', 'trade.invalid_price');
      }

      const host = hostOf(this);
      const market = await host.requireMarket({ symbol: bound.symbol, marketId: bound.marketId });
      const offGrid = (price: Amount | null) => price !== null && market.tickSize > ZERO && price % market.tickSize !== ZERO;
      if (offGrid(takeProfit) || offGrid(stopLoss)) {
        throw new TradeError(`${name} ${oto ? 'close' : 'exit'} price must be a whole number of price steps`, 'trade.invalid_price');
      }
      const clientOrderId = bound.clientOrderId as string;
      const entryId = orderIdFor(principal.userId, market.id, clientOrderId);
      await writeIntent(
        host,
        entryId,
        principal.userId,
        kind,
        takeProfit as Amount,
        stopLoss,
        resting ? { claims: captureAlgoPlaceGrant(principal), expiresAt: principal.expiresAt } : null,
      );

      const { bracket: _b, takeProfit: _tp, stopLoss: _sl, oto: _oto, close: _close, ...entryInput } = bound;
      const entry = await super.placeOrder(principal, withoutCarriedBody(entryInput as PlaceOrderInput));

      if (entry.status === 'open' || entry.status === 'pending') return entry;
      if (entry.status === 'recovery_required' || entry.status === 'hold_unknown') return entry;
      await placeBracketExit(this, principal, entryId, market, takeProfit as Amount, stopLoss);
      return entry;
    }
  };
}
