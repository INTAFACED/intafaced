import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { PAY_WITHDRAWAL_LIMITS, PAY_WITHDRAWAL_TIER_LIMITS } from '@intafaced/contracts/pay-withdrawal-procedures';
import { router } from '@intafaced/contracts/trpc';
import { makeTrpcWrap } from '../namespaces/trpc-domain-error.js';
import { payRefusal } from '../record-refusal.js';
import { guardRefusalToTrpc, PayGuardRefusal } from '../seams/guards.js';
import type { WithdrawalLimitReader } from './reader.js';

const wrap = makeTrpcWrap((err) => (err instanceof PayGuardRefusal ? guardRefusalToTrpc(err) : err));

/** What the account and verification pages show about a person's withdrawal limits. */
export function createCustomerLimitsRouter(reader: WithdrawalLimitReader) {
  return router({
    withdrawal: router({
      limits: mountRecord(
        PAY_WITHDRAWAL_LIMITS,
        ({ ctx, input }) => wrap(() => reader.allowance(ctx.principal.userId, input.assetId)),
        payRefusal,
      ),
      tierLimits: mountRecord(PAY_WITHDRAWAL_TIER_LIMITS, () => wrap(() => reader.published()), payRefusal),
    }),
  });
}
