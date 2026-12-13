import 'server-only';
import { edgeCall, type TradeCtx } from './edge';
import { parseAdapterStatus, type AdapterStatus } from './adapters-model';
import type { Outcome } from './outcome';

export const readAdapterStatus = (ctx: TradeCtx): Promise<Outcome<AdapterStatus>> =>
  edgeCall(ctx, { method: 'GET', path: '/admin/trade-ops/adapters/status', parse: parseAdapterStatus });
