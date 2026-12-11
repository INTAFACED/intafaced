import 'server-only';
import { BANK_OPS_PARTNER_PAY_IN_RECON } from '@intafaced/contracts/bank-ops-procedures';
import { edgeCall, trpcSpec, type Outcome, type TradeCtx } from '@/lib/trade-ops';
import { parsePartnerPayInRecon, type PartnerPayInRecon } from './partner-pay-in-recon-parse';

export function readPartnerPayInRecon(ctx: TradeCtx, from: string, to: string): Promise<Outcome<PartnerPayInRecon>> {
  return edgeCall(
    ctx,
    trpcSpec('bank', BANK_OPS_PARTNER_PAY_IN_RECON.path, BANK_OPS_PARTNER_PAY_IN_RECON.kind, { from, to }, parsePartnerPayInRecon),
  );
}
