import type { Sql } from 'postgres';
import type { OwnerFeeSchedule } from '../spot/fee-schedule.js';
import type { ApprovalBook } from './common.js';
import { TradeOpsAdmin, type TradeOpsDeps, type VenueMarketsRead } from './service.js';

export function wireTradeOpsAdmin(deps: {
  sql: Sql;
  approvals: ApprovalBook;
  feeSchedule?: OwnerFeeSchedule;
  vipProofKey?: Buffer | null;
  venueDesk?: TradeOpsDeps['venueDesk'];
  venueMarkets?: () => Promise<VenueMarketsRead | null>;
  venueRouting?: TradeOpsDeps['venueRouting'];
  venueOrders?: TradeOpsDeps['venueOrders'];
  chartFeed?: TradeOpsDeps['chartFeed'];
}): TradeOpsAdmin {
  return new TradeOpsAdmin({
    sql: deps.sql,
    ...(deps.feeSchedule ? { feeSchedule: deps.feeSchedule } : {}),
    ...(deps.venueMarkets ? { venueMarkets: deps.venueMarkets } : {}),
    ...(deps.venueDesk ? { venueDesk: deps.venueDesk } : {}),
    ...(deps.venueRouting ? { venueRouting: deps.venueRouting } : {}),
    ...(deps.venueOrders ? { venueOrders: deps.venueOrders } : {}),
    ...(deps.chartFeed ? { chartFeed: deps.chartFeed } : {}),
    vipProofKey: deps.vipProofKey ?? null,
    approvals: deps.approvals,
  });
}
