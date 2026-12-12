import { formatAmount, mul, mulBps, parseAmount, refusedWith, sub, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { Sql } from 'postgres';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { IfcFeeTerms } from './fee-schedule.js';
import { TradeError, type OrderRecord } from './types.js';

const IFC_FEE_REASON = 'trade.fill.fee_ifc';

export type IfcFeeFallback =
  'trade.fee_ifc_insufficient' | 'trade.fee_ifc_rebate_fill' | 'trade.fee_ifc_dust' | 'trade.fee_ifc_index_unset' | 'trade.fee_ifc_refused';

export interface IfcDiscountSource {
  discountBps(userId: string): Promise<number>;
}

const DISCOUNT_READ_MS = 2_000;

export function createIfcDiscountSource(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): IfcDiscountSource {
  const url = baseUrl.replace(/\/$/, '');
  const authHeaders = serviceCallSigner({ service: 'svc-trade', audience: 'svc-token', legacySecret: internalSecret, s2s });
  return {
    async discountBps(userId: string): Promise<number> {
      const target = `${url}/internal/stake/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetch(target, {
          method: 'GET',
          signal: AbortSignal.timeout(DISCOUNT_READ_MS),
          headers: {
            'content-type': 'application/json',
            ...authHeaders('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
        });
      } catch (err) {
        throw unavailable(`the token discount could not be read: ${(err as Error).message}`);
      }
      const body = (await response.json().catch(() => null)) as { feeDiscountBps?: unknown; message?: unknown } | null;
      if (!response.ok) {
        const said = typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`;
        throw unavailable(`the token discount could not be read: ${said}`);
      }
      const bps = body?.feeDiscountBps;
      if (bps === null) throw unavailable('the token discount could not be read: token_params.fee_discount_schedule is unset');
      if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 0 || bps >= 10_000) {
        throw unavailable('the token discount reply carried no discount');
      }
      return bps;
    },
  };
}

function unavailable(message: string): TradeError {
  return new TradeError(message, 'trade.fee_ifc_discount_unavailable');
}

export const UNWIRED_IFC_DISCOUNT: IfcDiscountSource = {
  async discountBps() {
    throw unavailable('paying fees in the token is not wired: svc-token is not configured for svc-trade');
  },
};

export function ifcFeeChoice(
  feeCurrency: string | undefined,
  received: string,
  terms: IfcFeeTerms | null | undefined,
): { readonly tokenAsset: string } | null {
  if (feeCurrency === undefined) return null;
  const asked = feeCurrency.trim().toUpperCase();
  if (asked === received.toUpperCase()) return null;
  if (!terms) {
    throw new TradeError(
      `fees are taken in ${received}; paying them in ${feeCurrency} needs the owner's token fee terms, which are not set`,
      asked === 'IFC' ? 'trade.fee_currency_ifc_unset' : 'trade.fee_currency_unsupported',
    );
  }
  if (asked !== terms.tokenAsset) {
    throw new TradeError(
      `fees are taken in ${received} or in ${terms.tokenAsset}; there is no paying them in ${feeCurrency}`,
      'trade.fee_currency_unsupported',
    );
  }
  if (terms.perUnit[received] === undefined) {
    throw new TradeError(
      `the owner has not published what one ${received} is worth in ${terms.tokenAsset}, so this fee cannot be paid in it`,
      'trade.fee_ifc_index_unset',
    );
  }
  return { tokenAsset: terms.tokenAsset };
}

export interface IfcPlacement {
  readonly tokenAsset: string;
  readonly discountBps: number;
}

export async function ifcFeeAtPlacement(
  feeCurrency: string | undefined,
  received: string,
  ownSpotOrder: boolean,
  terms: () => Promise<IfcFeeTerms | null | undefined>,
  discount: IfcDiscountSource,
  userId: string,
): Promise<IfcPlacement | null> {
  if (feeCurrency === undefined || feeCurrency.trim().toUpperCase() === received.toUpperCase()) return null;
  if (!ownSpotOrder) {
    throw new TradeError(
      `fees on this order are taken in ${received}; only a spot order you place yourself can pay them in ${feeCurrency}`,
      'trade.fee_currency_unsupported',
    );
  }
  const choice = ifcFeeChoice(feeCurrency, received, await terms());
  if (!choice) return null;
  return { tokenAsset: choice.tokenAsset, discountBps: await discount.discountBps(userId) };
}

export function ifcGross(fee: Amount, perUnit: string): Amount {
  return mul(fee, parseAmount(perUnit), 'floor');
}

export function ifcNet(gross: Amount, discountBps: number): Amount {
  return sub(gross, mulBps(gross, discountBps, 'ceil'));
}

export interface IfcLegDecision {
  readonly charged: { readonly tokenAsset: string; readonly net: Amount } | null;
  readonly fallback: IfcFeeFallback | null;
}

export const PAID_IN_RECEIVED: IfcLegDecision = { charged: null, fallback: null };

export interface IfcLedger {
  postRecipe(call: PostRecipeCall): Promise<unknown>;
  getTxByKey(idempotencyKey: string): Promise<unknown | null>;
}

export async function chargeIfcLeg(
  ledger: IfcLedger,
  leg: {
    readonly legId: string;
    readonly userId: string;
    readonly feeAsset: string;
    readonly fee: Amount;
    readonly discountBps: number;
    readonly terms: IfcFeeTerms | null | undefined;
    readonly rebateFill: boolean;
  },
): Promise<IfcLegDecision> {
  if (leg.fee <= 0n) return PAID_IN_RECEIVED;
  if (leg.rebateFill) return { charged: null, fallback: 'trade.fee_ifc_rebate_fill' };
  const perUnit = leg.terms?.perUnit[leg.feeAsset];
  if (!leg.terms || perUnit === undefined) return { charged: null, fallback: 'trade.fee_ifc_index_unset' };
  const gross = ifcGross(leg.fee, perUnit);
  if (ifcNet(gross, leg.discountBps) <= 0n) return { charged: null, fallback: 'trade.fee_ifc_dust' };
  const call = {
    recipe: 'feeCharge',
    input: {
      chargeId: ifcChargeId(leg.legId),
      userId: leg.userId,
      module: 'trade',
      reason: IFC_FEE_REASON,
      mode: 'token',
      tokenAssetId: leg.terms.tokenAsset,
      grossTokenAmount: formatAmount(gross),
      discountBps: leg.discountBps,
    },
  } as const satisfies PostRecipeCall;
  const { request: charge } = postRecipeRequest(call);
  const charged = { charged: { tokenAsset: leg.terms.tokenAsset, net: charge.entries[0]!.amount }, fallback: null };
  try {
    await ledger.postRecipe(call);
  } catch (err) {
    const fallback = fallbackFor(err);
    if (fallback === null) throw err;
    if (await ledger.getTxByKey(charge.idempotencyKey)) return charged;
    return { charged: null, fallback };
  }
  return charged;
}

function fallbackFor(err: unknown): IfcFeeFallback | null {
  if (refusedWith(err, ['ledger.insufficient_funds'])) return 'trade.fee_ifc_insufficient';
  if (refusedWith(err, ['ledger.invalid_entry', 'ledger.unbalanced', 'ledger.owner_identity_space'])) return 'trade.fee_ifc_refused';
  return null;
}

function ifcChargeId(legId: string): string {
  return `ifc:${legId}`;
}

export function ifcDecisionFromRow(
  row: { readonly fee_asset: string; readonly fee_amount: string; readonly fee_fallback?: string | null },
  received: string,
  tokenAsset: string,
): IfcLegDecision {
  if (row.fee_asset === tokenAsset && row.fee_asset !== received) {
    return { charged: { tokenAsset, net: parseAmount(row.fee_amount) }, fallback: null };
  }
  return { charged: null, fallback: (row.fee_fallback ?? null) as IfcFeeFallback | null };
}

export async function settleIfcLeg(
  deps: {
    readonly sql: Sql;
    readonly ledger: IfcLedger;
    readonly termsAt: (at: Date) => Promise<IfcFeeTerms | null>;
  },
  leg: {
    readonly legId: string;
    readonly marketId: string;
    readonly sequence: number;
    readonly role: 'maker' | 'taker';
    readonly order: Pick<OrderRecord, 'id' | 'userId' | 'createdAt' | 'feeCurrency' | 'feeIfcDiscountBps'>;
    readonly feeAsset: string;
    readonly fee: Amount;
    readonly rebateFill: boolean;
  },
  writeRow: (decision: IfcLegDecision, sql: Sql) => Promise<void>,
): Promise<IfcLegDecision> {
  const tokenAsset = leg.order.feeCurrency ?? null;
  if (tokenAsset === null || tokenAsset === leg.feeAsset) return PAID_IN_RECEIVED;
  return withLegLock(deps.sql, `trade.fill_fee_ifc:${leg.legId}`, async (sql) => {
    const [row] = await sql<Array<{ order_id: string; fee_asset: string; fee_amount: string; fee_fallback: string | null }>>`
      SELECT order_id, fee_asset, fee_amount::text AS fee_amount, fee_fallback FROM trade.fills
       WHERE market_id = ${leg.marketId} AND sequence = ${leg.sequence} AND liquidity = ${leg.role}
       LIMIT 1
    `;
    if (row) return row.order_id === leg.order.id ? ifcDecisionFromRow(row, leg.feeAsset, tokenAsset) : PAID_IN_RECEIVED;
    const decision = await chargeIfcLeg(deps.ledger, {
      legId: leg.legId,
      userId: leg.order.userId,
      feeAsset: leg.feeAsset,
      fee: leg.fee,
      discountBps: leg.order.feeIfcDiscountBps ?? 0,
      terms: await deps.termsAt(leg.order.createdAt),
      rebateFill: leg.rebateFill,
    });
    await writeRow(decision, sql);
    return decision;
  });
}

async function withLegLock<T>(sql: Sql, key: string, run: (sql: Sql) => Promise<T>): Promise<T> {
  const connection = await sql.reserve();
  let locked = false;
  try {
    await connection`SELECT pg_advisory_lock(hashtextextended(${key}, 0))`;
    locked = true;
    return await run(connection);
  } finally {
    try {
      if (locked) await connection`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`;
    } finally {
      connection.release();
    }
  }
}

export function sameFeeCurrency(stored: string | null | undefined, asked: string | undefined, received: string): boolean {
  const wanted = asked === undefined ? null : asked.trim().toUpperCase();
  return (stored ?? null) === (wanted === null || wanted === received.toUpperCase() ? null : wanted);
}
