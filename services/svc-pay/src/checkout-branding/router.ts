import type { Sql } from 'postgres';
import { router } from '@intafaced/contracts/trpc';
import { MerchantOpsError, wrapOps } from '../merchant-ops/errors.js';
import { resolveMerchantCaller } from '../merchant-ops/roles.js';
import { teamMemberCheck } from '../team-member-write.js';
import { CheckoutBrandings } from './branding.js';
import type { CheckoutLogoRule } from './logo-rules.js';
import {
  PAY_MERCHANT_CHECKOUT_BRANDING_GET,
  PAY_MERCHANT_CHECKOUT_BRANDING_SAVE,
} from '@intafaced/contracts/pay-merchant-checkout-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

export interface CheckoutBrandingMountDeps {
  readonly sql: Sql;
  readonly logoRule: CheckoutLogoRule;
}

export function createCheckoutBrandingRouter(deps: CheckoutBrandingMountDeps | undefined) {
  const brandings = deps ? new CheckoutBrandings(deps.sql, deps.logoRule) : null;
  const need = () => {
    if (!brandings || !deps) throw new MerchantOpsError('pay.merchant_ops_unavailable', 'unavailable');
    return { brandings, sql: deps.sql };
  };
  const teamMember = teamMemberCheck(() => need().sql);
  const callerOf = (ctx: { principal: { userId: string; kid?: string | undefined; mfa?: boolean; sub_account?: string | undefined } }) =>
    resolveMerchantCaller(need().sql, ctx.principal);
  return router({
    merchantCheckout: router({
      branding: router({
        get: mountRecord(
          PAY_MERCHANT_CHECKOUT_BRANDING_GET,
          ({ ctx }) => wrapOps(async () => need().brandings.get(await callerOf(ctx))),
          payRefusal,
        ),
        save: mountRecord(
          PAY_MERCHANT_CHECKOUT_BRANDING_SAVE,
          ({ ctx, input }) => wrapOps(async () => need().brandings.save(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
      }),
    }),
  });
}
