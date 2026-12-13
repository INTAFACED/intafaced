import type { Sql } from 'postgres';
import type { AccountRef } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { TradeService } from '../spot/trade-service.js';
import type { OwnerFeeSchedule } from '../spot/fee-schedule.js';
import type { OtcDeskLaw } from '../otc/desk-law.js';
import type { ApprovalBook } from './common.js';
import type { ConvertOwnerValues } from './fees-convert-desk.js';
import { TradeOpsAdmin, type TradeOpsDeps, type VenueMarketsRead } from './service.js';

function reader(): Principal {
  return {
    sub: 'svc-trade:operator-read',
    userId: 'svc-trade:operator-read',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    sid: '00000000-0000-4000-8000-000000000002',
    expiresAt: new Date(Date.now() + 60_000),
  };
}

export function wireTradeOpsAdmin(deps: {
  sql: Sql;
  trade: Pick<TradeService, 'cancelOrder' | 'reconcileOrder' | 'listMarket' | 'engineLiveOrderIds' | 'convertPairs'>;
  ledger: { balance(ref: AccountRef): Promise<{ accountId: string; amount: bigint }> } | null;
  approvals: ApprovalBook;
  feeSchedule?: OwnerFeeSchedule;
  vipProofKey?: Buffer | null;
  otcLaw?: OtcDeskLaw;
  metricsWindowSeconds?: number | null;
  sweepLimit?: number | null;
  sweepMinAgeSeconds?: number | null;
  sweepEnabled?: boolean;
  convert?: Omit<ConvertOwnerValues, 'pairs'>;
  venueDesk?: TradeOpsDeps['venueDesk'];
  venueMarkets?: () => Promise<VenueMarketsRead | null>;
  venueRouting?: TradeOpsDeps['venueRouting'];
  venueOrders?: TradeOpsDeps['venueOrders'];
  chartFeed?: TradeOpsDeps['chartFeed'];
}): TradeOpsAdmin {
  return new TradeOpsAdmin({
    sql: deps.sql,
    ...(deps.otcLaw ? { otcLaw: deps.otcLaw } : {}),
    metricsWindowSeconds: deps.metricsWindowSeconds ?? null,
    sweepLimit: deps.sweepLimit ?? null,
    sweepMinAgeSeconds: deps.sweepMinAgeSeconds ?? null,
    sweepEnabled: deps.sweepEnabled ?? false,
    engineLiveOrderIds: (marketId) => deps.trade.engineLiveOrderIds(marketId),
    ...(deps.convert ? { convert: { ...deps.convert, pairs: () => deps.trade.convertPairs(reader()) } } : {}),
    ...(deps.feeSchedule ? { feeSchedule: deps.feeSchedule } : {}),
    ...(deps.venueMarkets ? { venueMarkets: deps.venueMarkets } : {}),
    ...(deps.venueDesk ? { venueDesk: deps.venueDesk } : {}),
    ...(deps.venueRouting ? { venueRouting: deps.venueRouting } : {}),
    ...(deps.venueOrders ? { venueOrders: deps.venueOrders } : {}),
    ...(deps.chartFeed ? { chartFeed: deps.chartFeed } : {}),
    vipProofKey: deps.vipProofKey ?? null,
    ledger: deps.ledger,
    approvals: deps.approvals,
    reconcileOrder: (orderId, opts) => deps.trade.reconcileOrder(orderId, opts),
    listMarket: (input) => deps.trade.listMarket(input),
    cancelOrder: async (orderId, userId) => {
      const owner: Principal = {
        sub: userId,
        userId,
        scopes: ['trade:write'],
        tier: 'basic',
        mfa: false,
        sid: '00000000-0000-4000-8000-000000000001',
        expiresAt: new Date(Date.now() + 60_000),
      };
      await deps.trade.cancelOrder(owner, orderId);
    },
  });
}
