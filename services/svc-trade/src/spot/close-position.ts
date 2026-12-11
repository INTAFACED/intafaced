import { AuthError, requireScope, type Principal } from '@intafaced/auth';
import type { EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { classifyPostOutcome, formatAmount, LedgerError, parseAmount, type Amount, provesPostNotCommitted } from '@intafaced/ledger-client';
import { mul } from '@intafaced/ledger-client/money';
import { edgeTrustFromEnv } from '@intafaced/config';
import { env } from '../env.js';
import { orderIdFor } from './ids.js';
import { readNetPositionOnMatching } from './matching-close.js';
import type { MatchingClient } from './matching-client.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import { TradeError, type Market, type OrderRecord, type OrderSide } from './types.js';
import type { EdgeTrust } from '../edge-trust.js';
import { POSTING_FROZEN, POSTING_FROZEN_MESSAGE, publicLedgerCode, SETTLEMENT_PENDING } from '../ledger-public-code.js';
import { privateWrite } from '../route-inventory.js';

export const SPOT_CLOSE_POSITION_PATH = '/api/v1/spot/positions/close';

export type CloseSpotPositionInput = {
  marketId?: string;
  symbol?: string;
  clientOrderId: string;
};

let boundTrade: TradeService | null = null;

export function bindCloseSpotTrade(svc: TradeService): void {
  boundTrade = svc;
}

type CloseHost = {
  readonly matching: MatchingClient;
  readonly spotEnabled: boolean;
  requireMarket: (input: { symbol?: string; marketId?: string }) => Promise<Market>;
  findOrder: (orderId: string) => Promise<OrderRecord | null>;
  slippageCap: (marketId: string) => Promise<number | null>;
  placeOrder: (principal: Principal, input: PlaceOrderInput) => Promise<OrderRecord>;
};

function asHost(svc: object): CloseHost {
  return svc as unknown as CloseHost;
}

export function sumBuyFillNotional(fills: readonly { readonly price: string; readonly qty: string }[]): Amount {
  return fills.reduce((n, fill) => n + mul(parseAmount(fill.price), parseAmount(fill.qty), 'ceil'), 0n) as Amount;
}

export function closeHoldFailureAction(err: unknown): 'keep_recovery' | 'delete_intent' {
  return provesPostNotCommitted(err) && classifyPostOutcome(err) === 'refused' ? 'delete_intent' : 'keep_recovery';
}

function closeOrderInput(marketId: string, clientOrderId: string, side: OrderSide, qty: Amount): PlaceOrderInput {
  return {
    marketId,
    side,
    type: 'market',
    qty,
    tif: 'IOC',
    clientOrderId,
    positionClose: true,
    reduceOnly: true,
  } as PlaceOrderInput;
}

export async function closeSpotPosition(svc: TradeService, principal: Principal, input: CloseSpotPositionInput): Promise<OrderRecord> {
  requireScope(principal, 'trade:write');
  const host = asHost(svc);
  if (!host.spotEnabled) {
    throw new TradeError('spot trading is disabled by the operator kill-switch', 'trade.spot_disabled');
  }
  if (input.clientOrderId == null || input.clientOrderId.length < 1 || input.clientOrderId.length > 64) {
    throw new TradeError('clientOrderId is required (1–64 chars) so a retry cannot open a second hold', 'trade.client_order_id_required');
  }

  const market = await host.requireMarket(input);
  const userId = principal.userId;
  const orderId = orderIdFor(userId, market.id, input.clientOrderId);
  const existing = await host.findOrder(orderId);
  if (existing) return host.placeOrder(principal, closeOrderInput(market.id, input.clientOrderId, existing.side, existing.qty));

  const cap = market.paper ? null : await host.slippageCap(market.id);
  if (!market.paper && (cap == null || !Number.isInteger(cap) || cap < 1 || cap > 5000)) {
    throw new TradeError(
      'flatten has no owner protection floor (TRADE_MARKET_SLIPPAGE_CAP_BPS unset) — refuse rather than send an unbounded close',
      'trade.protection_unset',
    );
  }

  const net = await readNetPositionOnMatching(host.matching, market.id, userId);
  if (net === 0n) {
    throw new TradeError('account is flat on this book; trade does not invent a mark', 'trade.position_flat');
  }
  const side: OrderSide = net > 0n ? 'sell' : 'buy';
  const qty = (net > 0n ? net : -net) as Amount;
  try {
    return await host.placeOrder(principal, closeOrderInput(market.id, input.clientOrderId, side, qty));
  } catch (err) {
    if (err instanceof LedgerError && !(await host.findOrder(orderId))) throw new CloseNotFundedError(err);
    throw err;
  }
}

export class CloseNotFundedError extends Error {
  constructor(readonly ledger: LedgerError) {
    super('the close was not funded and never reached the engine');
    this.name = 'CloseNotFundedError';
    this.cause = ledger;
  }
}

export function withClosePosition(Base: typeof TradeService): typeof TradeService {
  return class ClosePosition extends Base {
    closeSpotPosition(principal: Principal, input: CloseSpotPositionInput) {
      return closeSpotPosition(this, principal, input);
    }
  };
}

export interface ClosePositionRestDeps {
  edgeSecret: string;
  edgeTrust?: EdgeTrust;
  serviceName: string;
  closeSpotPosition: (principal: Principal, input: CloseSpotPositionInput) => Promise<OrderRecord>;
}

export const CLOSE_NOT_FUNDED = 'trade.close_not_funded';
export const CLOSE_NOT_FUNDED_MESSAGE =
  'The close could not be funded, so it was not sent: nothing was traded and nothing is held. Check the balance free for this close';
export const CLOSE_SETTLEMENT_REFUSED = 'trade.close_settlement_refused';
export const CLOSE_SETTLEMENT_PENDING_MESSAGE =
  'The close reached the engine and its settlement is not confirmed: read the order before sending it again';
export const CLOSE_SETTLEMENT_REFUSED_MESSAGE =
  'The close reached the engine and the ledger refused a posting of its settlement; it is held for recovery: read the order before sending it again';
const SETTLEMENT_PENDING_ON: Readonly<Record<string, true>> = { 'ledger.frozen': true };
export const CLOSE_OUTCOME_UNKNOWN_MESSAGE =
  'The close did not finish and its outcome is not known: read the order before sending it again';

function sendError(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  return reply.code(status).send({ error: code, message });
}

export function attachClosePosition(app: FastifyInstance, deps: ClosePositionRestDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });

  app.post(SPOT_CLOSE_POSITION_PATH, privateWrite, async (req, reply) => {
    const edgeReq: EdgeRequest = { headers: req.headers as Record<string, string | string[] | undefined>, id: req.id };
    const principal = edgeContext(edgeReq).principal;
    if (!principal) return sendError(reply, 401, 'trade.unauthenticated', 'signed principal required');
    try {
      requireScope(principal, 'trade:write');
    } catch (error) {
      if (error instanceof AuthError) return sendError(reply, 403, 'trade.permission_denied', error.message);
      throw error;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.price !== undefined || body.qty !== undefined || body.amount !== undefined || body.mark !== undefined) {
      return sendError(reply, 400, 'trade.invalid_qty', 'close does not take a mark, qty, or price; matching owns the net');
    }
    const clientOrderId = typeof body.clientOrderId === 'string' ? body.clientOrderId : '';
    const marketId = typeof body.marketId === 'string' ? body.marketId : undefined;
    const symbol = typeof body.symbol === 'string' ? body.symbol : undefined;
    if (!clientOrderId || (!marketId && !symbol)) {
      return sendError(reply, 400, 'trade.bad_request', 'clientOrderId and marketId|symbol are required');
    }

    try {
      const order = await deps.closeSpotPosition(principal, { clientOrderId, marketId, symbol });
      return reply.code(200).send({
        id: order.id,
        marketId: order.marketId,
        clientOrderId: order.clientOrderId,
        side: order.side,
        type: order.type,
        qty: formatAmount(order.qty),
        filledQty: formatAmount(order.filledQty),
        status: order.status,
        rejectCode: order.rejectCode,
      });
    } catch (error) {
      if (error instanceof TradeError) {
        const status = error.code === 'trade.position_flat' ? 409 : error.code === 'trade.market_not_found' ? 404 : 400;
        return sendError(reply, status, error.code, error.message);
      }
      if (error instanceof CloseNotFundedError) {
        if (publicLedgerCode(error.ledger) === POSTING_FROZEN) {
          return sendError(reply, 503, POSTING_FROZEN, POSTING_FROZEN_MESSAGE);
        }
        return sendError(reply, 400, CLOSE_NOT_FUNDED, CLOSE_NOT_FUNDED_MESSAGE);
      }
      if (error instanceof LedgerError) {
        const outcome = classifyPostOutcome(error);
        if (SETTLEMENT_PENDING_ON[error.code] === true || outcome === 'unknown') {
          return sendError(reply, 503, SETTLEMENT_PENDING, CLOSE_SETTLEMENT_PENDING_MESSAGE);
        }
        return sendError(reply, 500, CLOSE_SETTLEMENT_REFUSED, CLOSE_SETTLEMENT_REFUSED_MESSAGE);
      }
      req.log.error({ err: error }, 'close-position failed with an untyped error');
      return sendError(reply, 503, SETTLEMENT_PENDING, CLOSE_OUTCOME_UNKNOWN_MESSAGE);
    }
  });
}

export function attachBoundClosePosition(app: FastifyInstance): void {
  if (!boundTrade) return;
  const trade = boundTrade;
  attachClosePosition(app, {
    edgeSecret: env.EDGE_PRINCIPAL_SECRET,
    edgeTrust: edgeTrustFromEnv(env),
    serviceName: env.SERVICE_NAME,
    closeSpotPosition: (principal, input) => closeSpotPosition(trade, principal, input),
  });
}
