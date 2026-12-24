import type { FastifyInstance, FastifyReply } from 'fastify';
import { AuthError, requireScope } from '@intafaced/auth';
import { checkAccess, screeningFailClosedFromEnv } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { formatAmount, mul, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import { toCcxtError } from '../ccxt-errors.js';
import type { EdgeTrust } from '../edge-trust.js';
import { isPaperOption } from '../market-lifecycle.js';
import { privateWrite } from '../route-inventory.js';
import { discountedFeeBps, FeeScheduleError, publishedProductBps, REGULAR_FEE_TIER, type OwnerFeeSchedule } from './fee-schedule.js';
import type { PaperOptionField, PlaceOrderInput } from './paper-option-orders.js';
import { TradeError, type Market, type TimeInForce } from './types.js';

const PREVIEW_PATH = '/api/v1/orders/preview';

const FIELDS = new Set(['symbol', 'side', 'type', 'amount', 'price', 'timeInForce', 'postOnly', 'clientOrderId']);
const TIFS: readonly string[] = ['GTC', 'IOC', 'FOK', 'PO', 'MOC', 'GTD'] satisfies readonly TimeInForce[];

interface PreviewRefusal {
  code: string;
  field: PaperOptionField | 'region';
  message: string;
  data?: Record<string, string>;
}

export interface PaperOptionPreviewDeps {
  edgeSecret?: string | undefined;
  edgeTrust?: EdgeTrust;
  serviceName: string;
  marketBySymbol(symbol: string): Promise<Market | null>;
  refusals(market: Market, order: PlaceOrderInput): Promise<Array<{ field: PaperOptionField; error: TradeError }>>;
  feeScheduleNow(): Promise<OwnerFeeSchedule>;
  feeDiscountBps(userId: string): Promise<number>;
}

function sendError(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  return reply.code(status).send({ error: code, message });
}

function parsePositive(value: unknown): Amount | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = parseAmount(value.trim());
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

/** What a paper option order would cost and why it would be refused. The refusals are the ones placing it would give. */
export function registerPaperOptionPreviewRest(app: FastifyInstance, deps: PaperOptionPreviewDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });

  app.post(PREVIEW_PATH, privateWrite, async (req, reply) => {
    const edge = edgeContext({ headers: req.headers as Record<string, string | string[] | undefined>, id: req.id });
    const principal = edge.principal;
    if (!principal) return sendError(reply, 401, 'trade.unauthenticated', 'signed principal required');
    try {
      requireScope(principal, 'trade:read');
    } catch (error) {
      if (error instanceof AuthError) return sendError(reply, 403, 'trade.permission_denied', error.message);
      throw error;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const extra = Object.keys(body).filter((key) => !FIELDS.has(key));
    if (extra.length > 0) {
      return sendError(
        reply,
        400,
        'trade.order_preview_server_values_only',
        `preview values are server-authored; unsupported fields: ${extra.sort().join(', ')}`,
      );
    }
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim() : '';
    const side = body.side === 'buy' || body.side === 'sell' ? body.side : null;
    const type = typeof body.type === 'string' ? body.type.trim() : '';
    const qty = parsePositive(body.amount);
    if (!symbol || !side || !type || qty === null || (body.price !== undefined && typeof body.price !== 'string')) {
      return sendError(
        reply,
        400,
        'trade.order_preview_invalid',
        'symbol, side, type, and positive decimal-string amount are required (price if present must be a decimal string)',
      );
    }
    const asked = typeof body.timeInForce === 'string' && TIFS.includes(body.timeInForce) ? (body.timeInForce as TimeInForce) : 'GTC';
    if (body.postOnly === true && asked !== 'GTC' && asked !== 'PO') {
      return sendError(reply, 400, 'trade.invalid_price', 'postOnly cannot be combined with an immediate time-in-force');
    }
    const tif: TimeInForce = body.postOnly === true ? 'PO' : asked;

    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendError(reply, 404, 'trade.market_not_found', 'market is not listed');
    if (!isPaperOption(market)) {
      const refused = toCcxtError(new TradeError('we take no orders on a book of our own', 'trade.spot_disabled'));
      return sendError(reply, refused?.status ?? 503, 'trade.spot_disabled', 'we take no orders on a book of our own');
    }

    const price = parsePositive(body.price);
    const refusals: PreviewRefusal[] = (await deps.refusals(market, { symbol, side, type, qty, price, tif })).map(({ field, error }) => ({
      code: error.code,
      field,
      message: error.message,
      ...(error.data ? { data: { ...error.data } } : {}),
    }));
    const priced = price !== null && !refusals.some((r) => r.field === 'price') ? price : null;

    const schedule = await deps.feeScheduleNow();
    let rates: { makerBps: number; takerBps: number } | null = null;
    try {
      const published = publishedProductBps(schedule, 'spot', { symbol: market.symbol });
      const discount = published ? await deps.feeDiscountBps(principal.userId) : 0;
      rates = published && {
        makerBps: discountedFeeBps(published.makerBps, discount),
        takerBps: discountedFeeBps(published.takerBps, discount),
      };
    } catch (error) {
      if (!(error instanceof FeeScheduleError)) {
        refusals.push({ code: 'trade.perks_unavailable', field: 'fee', message: 'rank discount is unavailable' });
      }
    }

    const access = checkAccess({
      module: 'trade',
      plane: 'fiat',
      region: edge.region,
      kycTier: principal.tier,
      screeningFailClosed: screeningFailClosedFromEnv(),
    });
    if (!access.allowed) refusals.push({ code: access.code, field: 'region', message: access.reason });

    const feeRole = tif === 'PO' ? 'maker' : 'taker';
    const feeBps = rates && (feeRole === 'maker' ? rates.makerBps : rates.takerBps);
    const fee = priced === null || feeBps === null ? null : mulBps(side === 'buy' ? qty : mul(priced, qty, 'floor'), feeBps, 'ceil');
    return reply.send({
      symbol: market.symbol,
      side,
      type,
      amount: formatAmount(qty),
      price: priced === null ? null : formatAmount(priced),
      stopPrice: null,
      timeInForce: tif,
      holdAsset: priced === null ? null : side === 'buy' ? market.quoteAsset : market.baseAsset,
      holdAmount: priced === null ? null : '0',
      protectionPrice: null,
      estimatedFee: fee === null ? null : formatAmount(fee),
      feeAsset: fee === null ? null : side === 'buy' ? market.baseAsset : market.quoteAsset,
      feeBps,
      feeRole,
      feeScheduleVersion: schedule.published === true ? schedule.version : null,
      feeTier: REGULAR_FEE_TIER,
      makerFeeBps: rates?.makerBps ?? null,
      takerFeeBps: rates?.takerBps ?? null,
      makerRebateBps: rates ? 0 : null,
      exitFees: null,
      orderable: refusals.length === 0,
      refusals,
    });
  });
}
