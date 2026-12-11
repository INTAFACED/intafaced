import {
  QUANT_APPROVAL_REQUIRED,
  QUANT_LIVE_DEPLOY_UNAVAILABLE,
  QUANT_LIVE_DISABLED,
  QUANT_LIVE_ORDER_TYPE_UNSUPPORTED,
  QUANT_LIVE_PLAN_UNSUPPORTED,
  QuantError,
} from '../errors.js';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { QUANT_LIVE_CHECK, QUANT_LIVE_DEPLOY } from '@intafaced/contracts/quant-live-procedures';
import { withQuantSpan } from '../tracing.js';
import { quantRefusal, toTrpc, type QuantCore } from './core.js';

export function liveRoutes(core: QuantCore) {
  const { liveCheckOf, accountOf } = core;
  return router({
    check: mountRecord(
      QUANT_LIVE_CHECK,
      async ({ input, ctx }) => {
        try {
          return await liveCheckOf(accountOf(ctx, input.accountId), input.strategyId, input.strategyVersion);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    deploy: mountRecord(
      QUANT_LIVE_DEPLOY,
      async ({ input, ctx }) =>
        withQuantSpan('quant.live.deploy', { language: 'none' }, async () => {
          try {
            const check = await liveCheckOf(accountOf(ctx, input.accountId), input.strategyId, input.strategyVersion);
            if (!check.approval.allowed) {
              throw new QuantError(
                QUANT_APPROVAL_REQUIRED,
                `version ${check.strategyVersion} needs a different member's approval before it goes live; nothing was deployed and nothing was stored`,
              );
            }
            if (!check.liveEnabled) {
              throw new QuantError(
                QUANT_LIVE_DISABLED,
                'live trading for strategies is switched off on INTAFACED; nothing was deployed and nothing was stored',
              );
            }
            const refused = check.orderTypes.find((row) => !row.supported);
            if (refused) {
              throw new QuantError(
                refused.code === 'quant.live_plan_unsupported' ? QUANT_LIVE_PLAN_UNSUPPORTED : QUANT_LIVE_ORDER_TYPE_UNSUPPORTED,
                `${refused.source} — a live deploy can't place it; nothing was stored`,
              );
            }
            throw new QuantError(
              QUANT_LIVE_DEPLOY_UNAVAILABLE,
              'this build makes no funding move and starts no live run; nothing was stored',
            );
          } catch (err) {
            toTrpc(err);
          }
        }),
      quantRefusal,
    ),
  });
}
