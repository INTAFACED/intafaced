import { z } from 'zod';
import {
  merchantControlGetInputSchema,
  merchantControlProfileSchema,
  merchantControlApprovalListInputSchema,
  merchantControlApprovalDecideInputSchema,
  payoutApprovalSchema,
} from '@intafaced/contracts/merchant-control';
import { router, anyScopeProcedure } from '@intafaced/contracts/trpc';
import type { Principal } from '@intafaced/auth';
import { ControlError } from '../control/errors.js';
import type { ControlService } from '../control/service.js';
import { isInteractivePrincipal, type MerchantRole } from '../merchant-ops/roles.js';
import { toContractApproval } from '../control/approvals.js';
import { guarded } from './control-errors.js';
import { PAY_OR_ONBOARD, teamMemberCheck } from '../team-member-write.js';
import { notBuilt } from './errors.js';
import { merchantReserveViewSchema } from '@intafaced/contracts/merchant-control';
import { refuseTopUpUnwired } from '../merchant-pay-dev-out/top-up.js';
import { ownMerchantRead } from '../own-merchant-read.js';
import { projectTierList } from '../team-read-projection.js';
import {
  PAY_MERCHANT_CONTROL_GET,
  PAY_MERCHANT_CONTROL_RESERVE,
  PAY_MERCHANT_CONTROL_TOP_UP_OPTIONS,
  PAY_MERCHANT_CONTROL_USAGE,
  PAY_MERCHANT_CONTROL_PRICING_PREVIEW,
  PAY_MERCHANT_CONTROL_APPROVALS_CANCEL,
  PAY_MERCHANT_CONTROL_APPROVALS_REQUEST,
  PAY_MERCHANT_CONTROL_LIMITS_OPEN,
  PAY_MERCHANT_CONTROL_LIMITS_WITHDRAW,
  PAY_MERCHANT_CONTROL_PRICING_HISTORY,
  PAY_MERCHANT_CONTROL_APPROVALS_LIST,
  PAY_MERCHANT_CONTROL_TIERS_LIST,
  PAY_MERCHANT_CONTROL_APPROVALS_DECIDE,
  PAY_MERCHANT_CONTROL_LIMITS_REQUEST_INCREASE,
} from '@intafaced/contracts/pay-merchant-control-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

const LIMIT_ASK_ROLES = new Set<MerchantRole>(['owner', 'admin', 'finance']);

async function assertLimitAsk(control: ControlService, principal: Principal, merchantId: string): Promise<void> {
  if (!isInteractivePrincipal(principal)) throw new ControlError('pay.interactive_required');
  await control.assertCanView(principal, merchantId);
  const role = await control.roleOnMerchant(principal, merchantId);
  if (role === null || !LIMIT_ASK_ROLES.has(role)) throw new ControlError('pay.merchant_not_found');
}

export function createMerchantControlRouter(control?: ControlService) {
  const read = ownMerchantRead();
  if (!control) {
    const decide = anyScopeProcedure(PAY_OR_ONBOARD, { module: 'pay' });
    return router({
      merchantControl: router({
        get: read
          .input(merchantControlGetInputSchema)
          .output(merchantControlProfileSchema)
          .query(() => notBuilt('merchantControl.get')),
        reserve: read
          .input(merchantControlGetInputSchema)
          .output(merchantReserveViewSchema)
          .query(() => notBuilt('merchantControl.reserve')),
        topUp: router({
          options: read
            .input(merchantControlGetInputSchema)
            .output(z.never())
            .query(() => notBuilt('merchantControl.topUp.options')),
        }),
        approvals: router({
          list: read
            .input(merchantControlApprovalListInputSchema)
            .output(z.array(payoutApprovalSchema))
            .query(() => notBuilt('merchantControl.approvals.list')),
          decide: decide
            .input(merchantControlApprovalDecideInputSchema)
            .output(payoutApprovalSchema)
            .mutation(() => notBuilt('merchantControl.approvals.decide')),
        }),
      }),
    });
  }

  const principalOf = (ctx: { principal: Principal | null }): Principal => ctx.principal as Principal;
  const teamMember = teamMemberCheck(() => control.db);

  return router({
    merchantControl: router({
      get: mountRecord(
        PAY_MERCHANT_CONTROL_GET,
        ({ ctx, input }) =>
          guarded(async () => {
            await control.assertCanView(principalOf(ctx), input.merchantId);
            return control.profile(input.merchantId);
          }),
        payRefusal,
      ),
      reserve: mountRecord(
        PAY_MERCHANT_CONTROL_RESERVE,
        ({ ctx, input }) =>
          guarded(async () => {
            await control.assertCanView(principalOf(ctx), input.merchantId);
            return control.reserve(input.merchantId);
          }),
        payRefusal,
      ),
      topUp: router({
        options: mountRecord(
          PAY_MERCHANT_CONTROL_TOP_UP_OPTIONS,
          ({ ctx, input }) =>
            guarded(async () => {
              await control.assertCanView(principalOf(ctx), input.merchantId);
              return refuseTopUpUnwired();
            }),
          payRefusal,
        ),
      }),
      usage: mountRecord(
        PAY_MERCHANT_CONTROL_USAGE,
        ({ ctx, input }) =>
          guarded(async () => {
            await control.assertCanView(principalOf(ctx), input.merchantId);
            return control.usage(input.merchantId);
          }),
        payRefusal,
      ),
      tiers: router({
        list: mountRecord(
          PAY_MERCHANT_CONTROL_TIERS_LIST,
          ({ ctx, input }) =>
            guarded(async () => {
              const principal = principalOf(ctx);
              await control.assertCanView(principal, input.merchantId);
              const role = await control.roleOnMerchant(principal, input.merchantId);
              return projectTierList(await control.merchantTierList(input.merchantId), role);
            }),
          payRefusal,
        ),
      }),
      pricing: router({
        preview: mountRecord(
          PAY_MERCHANT_CONTROL_PRICING_PREVIEW,
          ({ ctx, input }) =>
            guarded(async () => {
              await control.assertCanView(principalOf(ctx), input.merchantId);
              return control.previewPricing(input);
            }),
          payRefusal,
        ),
        history: mountRecord(
          PAY_MERCHANT_CONTROL_PRICING_HISTORY,
          ({ ctx, input }) =>
            guarded(async () => {
              await control.assertCanView(principalOf(ctx), input.merchantId);
              return control.pricingHistory(input.merchantId, input.limit);
            }),
          payRefusal,
        ),
      }),
      limits: router({
        open: mountRecord(
          PAY_MERCHANT_CONTROL_LIMITS_OPEN,
          ({ ctx, input }) =>
            guarded(async () => {
              await control.assertCanView(principalOf(ctx), input.merchantId);
              return control.openLimitRequest(input.merchantId);
            }),
          payRefusal,
        ),
        requestIncrease: mountRecord(
          PAY_MERCHANT_CONTROL_LIMITS_REQUEST_INCREASE,
          ({ ctx, input }) =>
            guarded(async () => {
              const principal = principalOf(ctx);
              await assertLimitAsk(control, principal, input.merchantId);
              return control.requestLimitIncrease(principal, input);
            }),
          payRefusal,
        ),
        withdraw: mountRecord(
          PAY_MERCHANT_CONTROL_LIMITS_WITHDRAW,
          ({ ctx, input }) =>
            guarded(async () => {
              const principal = principalOf(ctx);
              await assertLimitAsk(control, principal, input.merchantId);
              return control.withdrawLimitRequest(principal, input);
            }),
          payRefusal,
        ),
      }),
      approvals: router({
        list: mountRecord(
          PAY_MERCHANT_CONTROL_APPROVALS_LIST,
          ({ ctx, input }) =>
            guarded(async () => {
              const page = await control.approvals.list(principalOf(ctx), input);
              return {
                items: page.items.map(toContractApproval),
                nextCursor: page.nextCursor,
                dailyPayoutRemaining: page.dailyPayoutRemaining,
              };
            }),
          payRefusal,
        ),
        request: mountRecord(
          PAY_MERCHANT_CONTROL_APPROVALS_REQUEST,
          ({ ctx, input }) => guarded(async () => toContractApproval(await control.approvals.request(principalOf(ctx), input))),
          payRefusal,
        ),
        decide: mountRecord(
          PAY_MERCHANT_CONTROL_APPROVALS_DECIDE,
          ({ ctx, input }) => guarded(async () => toContractApproval(await control.approvals.decide(principalOf(ctx), input))),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        cancel: mountRecord(
          PAY_MERCHANT_CONTROL_APPROVALS_CANCEL,
          ({ ctx, input }) => guarded(async () => toContractApproval(await control.approvals.cancel(principalOf(ctx), input))),
          payRefusal,
        ),
      }),
    }),
  });
}
