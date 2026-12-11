import { asAssetId } from '@intafaced/contracts/asset-id';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { jsonValueSchema } from '@intafaced/contracts/procedure-strict-schema';
import { payWithdrawalSchema } from '@intafaced/contracts/pay-money-room';
import {
  PAY_WITHDRAWAL_CANCEL,
  PAY_WITHDRAWAL_CREATE,
  PAY_WITHDRAWAL_DESTINATION,
  PAY_WITHDRAWAL_GET,
  PAY_WITHDRAWAL_HISTORY,
  PAY_WITHDRAWAL_LIMITS,
  PAY_WITHDRAWAL_NETWORK_RULES,
  PAY_WITHDRAWAL_QUOTE,
  PAY_WITHDRAWAL_TIER_LIMITS,
} from '@intafaced/contracts/pay-withdrawal-procedures';
import { payRefusal } from './record-refusal.js';
import { isCancellable, shownStatus } from './withdrawals/status.js';
import { INTERNAL_RAIL } from './withdrawals/internal.js';
import { ELIGIBILITY_REASONS } from './withdrawals/eligibility.js';
import { WithdrawalQuoteError, withdrawalQuoteToTrpcError } from './withdrawals/quotes/errors.js';
import { WithdrawalApprovalError, withdrawalApprovalToTrpcError } from './withdrawals/approvals/errors.js';
import { AllowlistError, allowlistToTrpcError } from './withdrawals/allowlist/errors.js';
import type { WithdrawalQuoteService } from './withdrawals/quotes/service.js';
import {
  readWithdrawalNetworkRules,
  refuseWithdrawalTag,
  WithdrawalNetworkRuleError,
  withdrawalNetworkRuleToTrpcError,
} from './withdrawals/network-rules/service.js';
import { z } from 'zod';
import type { Sql } from 'postgres';
import { AuthError, hasScope, requireMfa } from '@intafaced/auth';
import { paySettlementDetailViewSchema, paySettlementViewSchema } from '@intafaced/contracts/pay-merchant-reads';
import { router, scopedProcedure, publicProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { merchantPortalExtensions } from './merchant-portal/router.js';
import type { MerchantTermsConfig } from './merchant-portal/terms.js';
import { credentialAuthority } from './payment-authority.js';
import { formatAmount, parseAmount, refusedWith, type Amount } from '@intafaced/ledger-client';
import { DualControlError } from './dual-control.js';
import {
  ActionApprovalConsumeError,
  consumePayApproval,
  readApprovalIds,
  type ActionApprovalConsumer,
  unwiredApprovalConsumer,
} from './action-approval-consume.js';
import { depositCreditFields, fraudContestDisputeFields, fraudOpenDisputeFields, fraudResolveReviewFields } from './approval-bindings.js';
import { PAY_MERCHANT_DECIDE_KYB, kybApprovalFields, loadKybDecisionBinding } from './kyb-decision-binding.js';
import { ControlError } from './control/errors.js';
import { toTrpcError as controlToTrpcError } from './namespaces/control-errors.js';
import { PayError, type PayService } from './payment-service.js';
import { openingTxIdFromDetail } from './payment-service/internal.js';
import { assertSandboxKeyDoesNotLookLive } from './sandbox-key-routing.js';
import { merchantFeeView, type MerchantStarterFee } from './starter-fee.js';
import { DestinationKindError } from './payout-destination.js';
import {
  assertOnlyPayoutDestinations,
  PayoutDestinationConflictError,
  PayoutDestinationHeldError,
  PayoutDestinationInFlightError,
  PayoutDestinationMissingError,
  PayoutDestinationNotFoundError,
  PayoutDestinationNotHeldError,
  PayoutDestinationUnverifiedError,
  type MerchantPayoutDestinations,
} from './merchant-payout-destination.js';
import type { UserMoneyService, WithdrawalRecord } from './user-money-service.js';
import type { RailRegistry } from './rails/registry.js';
import { PublicCheckoutUnavailable, SandboxRailRefusal } from './rails/posture.js';
import { guardRefusalToTrpc, PayGuardRefusal } from './seams/guards.js';
import { isInteractivePrincipal, seesFullPricing } from './merchant-ops/roles.js';
import { maskRailRef, PaymentPrivacy, seesClearRailRef } from './merchant-ops/payment-views.js';
import { paymentPrivacyProcedures } from './merchant-ops/payment-views-router.js';
import {
  loadDestinationHoldSeconds,
  notifyMerchantOwners,
  PayoutDestinationChange,
  roleOnMerchantForDestination,
  verifyDestinationStepUp,
} from './payout-destination-change.js';
import { assertMerchantAreaAccess, refuseAsMissing, type MerchantAreaFence } from './merchant-ownership.js';
import { allowMerchantRead, type MerchantReadAudience } from './merchant-read-access.js';
import { logPaymentFactsReadFailure } from './payment-facts-log.js';
import { projectPricingSnapshot, projectTeamHistoryEvent } from './team-read-projection.js';
import type { MerchantReadPermission, MerchantTeamRead } from './merchant-team-read.js';
import { areaForSurface, type PayfacSurface } from './payfac-permissions.js';
import { assertRoutingInputsPresent, RoutingInputError } from './routing-inputs.js';
import {
  REFERENCE_RAIL_ROUTING_PROFILES,
  selectSmartCheckoutRail,
  SmartRoutingNoRailError,
  toRoutingDecisionRecord,
  type RailRoutingProfile,
} from './routing/decide.js';
import { evaluateFraud } from './fraud/evaluate.js';
import { describeFraudPolicy } from './fraud/fraud-policy.js';
import { describeRoutingPolicy } from './routing/routing-policy.js';
import { defaultFraudReviewQueue, FraudReviewError, type FraudReviewCase } from './fraud/review-queue.js';
import { PostgresFraudReviewQueue, type DurableReviewCase } from './fraud/review-queue-store.js';
import {
  defaultDisputeCaseStore,
  DisputeCaseError,
  refuseChargebackOpeningPostedShortfallUnfunded,
  refuseChargebackPlanConflict,
  refuseChargebackShortfallUnfunded,
  type ChargebackLedgerRefuse,
  type DisputeCaseStore,
} from './fraud/dispute-case.js';
import { describeCmsPluginStatus } from './plugins/cms-status.js';
import { describePluginsPolicy } from './plugins/plugins-policy.js';
import { PAY_PUBLIC_API_BASE } from './plugins/reference-client.js';
import { ownMerchantRead } from './own-merchant-read.js';
import { OnboardingDraftStore } from './onboarding-draft.js';
import { assetIdSchema, amountSchema, paymentView } from '@intafaced/contracts/pay-call-schemas';
import { PAY_DEPOSIT_CREDIT } from '@intafaced/contracts/pay-deposit-procedures';
import {
  PAY_PAYMENT_GET,
  PAY_PAYMENT_HISTORY,
  PAY_PAYMENT_LIST,
  PAY_PAYMENT_AUTHORIZE,
  PAY_PAYMENT_CAPTURE,
  PAY_PAYMENT_CREATE,
  PAY_PAYMENT_REFUNDS_GET,
  PAY_PAYMENT_REFUND,
  PAY_PAYMENT_REFUNDS_LIST,
} from '@intafaced/contracts/pay-payment-procedures';
import {
  PAY_MERCHANT_STARTER_FEE,
  PAY_MERCHANT_ME,
  PAY_MERCHANT_BALANCES,
  PAY_MERCHANT_LIST_LINKS,
  PAY_MERCHANT_DEACTIVATE_LINK,
  PAY_MERCHANT_GET_LINK,
  PAY_MERCHANT_STATEMENT_LIST,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_LIST,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_CANCEL_HOLD,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_SET_DEFAULT,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_REMOVE,
  PAY_MERCHANT_PROFILE,
  PAY_MERCHANT_CREATE_LINK,
  PAY_MERCHANT_ONBOARDING_DRAFT,
  PAY_MERCHANT_SAVE_ONBOARDING_DRAFT,
  PAY_MERCHANT_SUBMIT_KYB,
  PAY_MERCHANT_CHECKOUT_SETTINGS_GET,
  PAY_MERCHANT_CREATE,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD,
  PAY_MERCHANT_SET_PAYOUT_DESTINATION,
} from '@intafaced/contracts/pay-merchant-procedures';
import { PAY_RESOLVE_LINK } from '@intafaced/contracts/pay-resolve-link-procedures';
import { PAY_CHECKOUT_STATUS, PAY_CHECKOUT_OPEN } from '@intafaced/contracts/pay-checkout-procedures';
import {
  PAY_SETTLEMENT_LIST,
  PAY_SETTLEMENT_GET,
  PAY_SETTLEMENT_RELEASE,
  PAY_SETTLEMENT_LINES,
  PAY_SETTLEMENT_CLEARING,
  PAY_SETTLEMENT_LIFECYCLE,
  PAY_SETTLEMENT_PAYOUT,
  PAY_SETTLEMENT_RUN,
} from '@intafaced/contracts/pay-settlement-procedures';
import { PAY_RAIL_HEALTH } from '@intafaced/contracts/pay-rail-health-procedures';
import { PAY_FRAUD_LIST_OPEN_REVIEWS } from '@intafaced/contracts/pay-fraud-procedures';

const jsonRecordSchema = z.record(z.string(), jsonValueSchema);

const withdrawalView = payWithdrawalSchema;

type PaymentViewOut = z.infer<typeof paymentView>;
type SettlementViewOut = z.infer<typeof paySettlementViewSchema>;
type SettlementDetailOut = z.infer<typeof paySettlementDetailViewSchema>;
type WithdrawalViewOut = z.infer<typeof withdrawalView>;

function reviewReasons(c: FraudReviewCase | DurableReviewCase): Array<{ ruleId: string; detail: string }> {
  if ('decision' in c) return c.decision.reasons.map((r) => ({ ruleId: r.ruleId, detail: r.detail }));
  return c.reasons.map((r) => ({ ruleId: r.ruleId, detail: r.detail }));
}

function sandboxKeyEnv(principal: { key_env?: string } | null | undefined): { keyEnv: 'sandbox' } | Record<string, never> {
  return principal?.key_env === 'sandbox' ? { keyEnv: 'sandbox' } : {};
}

export function createPayRouter(
  pay: PayService,
  rails: RailRegistry,
  userMoney: UserMoneyService,
  trees: MerchantAreaFence | null = null,
  destinations: MerchantPayoutDestinations = assertOnlyPayoutDestinations(),
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
  teamReads: MerchantTeamRead | null = null,
  disputeCases: DisputeCaseStore = defaultDisputeCaseStore,
  portalSql: Sql | null = null,
  starterFee: MerchantStarterFee | null = null,
  withdrawalQuotes: WithdrawalQuoteService | null = null,
  withdrawalApprovals: { assertDirectAllowed: WithdrawalDirectGate } | null = null,
  merchantTerms: MerchantTermsConfig | null = null,
) {
  const fraudReviews =
    portalSql && typeof portalSql.unsafe === 'function' && typeof portalSql.json === 'function'
      ? new PostgresFraudReviewQueue(portalSql)
      : null;

  const destinationChange = new PayoutDestinationChange(
    destinations,
    async (userId, merchantId) => {
      if (!portalSql) throw new PayError('Payout destination changes need the pay database', 'pay.payout_destination_missing');
      return roleOnMerchantForDestination(portalSql, userId, merchantId);
    },
    verifyDestinationStepUp,
    approvals,
    loadDestinationHoldSeconds(process.env.PAY_DESTINATION_HOLD_SECONDS),
    portalSql
      ? notifyMerchantOwners(portalSql)
      : async () => {
          throw new PayError('Payout destination changes need the pay database', 'pay.payout_destination_missing');
        },
  );

  type DestinationPrincipal = { userId: string; sid: string; kid?: string; mfa?: boolean; sub_account?: string } | null | undefined;
  const destinationCaller = (principal: DestinationPrincipal) => {
    if (principal == null || !principal.userId || !principal.sid) {
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
    }
    return {
      userId: principal.userId,
      sessionId: principal.sid,
      viaApiKey: principal.kid !== undefined,
      interactive: isInteractivePrincipal(principal),
    };
  };
  const addDestination = (principal: DestinationPrincipal, input: { merchantId: string; railId: string; kind: string; ref: string }) =>
    destinationChange.add({
      caller: destinationCaller(principal),
      merchantId: input.merchantId,
      railId: input.railId,
      kind: input.kind,
      ref: input.ref,
    });

  const setDestination = (
    principal: DestinationPrincipal,
    input: {
      merchantId: string;
      railId: string;
      kind: string;
      ref: string;
      stepUpApprovalId?: string | null;
    },
  ) => {
    return destinationChange.set({
      caller: destinationCaller(principal),
      merchantId: input.merchantId,
      railId: input.railId,
      kind: input.kind,
      ref: input.ref,
      stepUpApprovalId: input.stepUpApprovalId,
    });
  };

  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw toTrpcError(err);
    }
  };

  const assertAccess = (principalUserId: string | undefined, merchantId: string, surface: PayfacSurface) =>
    assertMerchantAreaAccess(pay, principalUserId, merchantId, areaForSurface(surface), trees);

  const assertRead = (
    principalUserId: string | undefined,
    merchantId: string,
    surface: PayfacSurface,
    permission: MerchantReadPermission,
  ) =>
    allowMerchantRead({
      ownerCheck: () => assertAccess(principalUserId, merchantId, surface),
      team: teamReads,
      userId: principalUserId,
      merchantId,
      permission,
    });

  const assertPaymentAccess = (principalUserId: string | undefined, paymentId: string, merchantId: string, surface: PayfacSurface) =>
    refuseAsMissing(
      assertAccess(principalUserId, merchantId, surface),
      () => new PayError(`Payment ${paymentId} not found`, 'pay.payment_not_found'),
    );
  const assertSettlementAccess = (principalUserId: string | undefined, settlementId: string, merchantId: string, surface: PayfacSurface) =>
    refuseAsMissing(
      assertAccess(principalUserId, merchantId, surface),
      () => new PayError(`Settlement ${settlementId} not found`, 'pay.settlement_not_found'),
    );
  const assertPaymentRead = (principalUserId: string | undefined, paymentId: string, merchantId: string) =>
    refuseAsMissing(
      assertRead(principalUserId, merchantId, 'trpc.payment.get', 'payments.read'),
      () => new PayError(`Payment ${paymentId} not found`, 'pay.payment_not_found'),
    );
  const assertSettlementRead = (principalUserId: string | undefined, settlementId: string, merchantId: string) =>
    refuseAsMissing(
      assertRead(principalUserId, merchantId, 'trpc.settlement.get', 'settlements.read'),
      () => new PayError(`Settlement ${settlementId} not found`, 'pay.settlement_not_found'),
    );

  const paymentOut = async (
    view: Awaited<ReturnType<PayService['getPayment']>>,
    audience: MerchantReadAudience,
    afterCommit: boolean,
  ): Promise<PaymentViewOut> => {
    let facts: { pricingSnapshot: { fee: string } | null; failure: PaymentViewOut['failure'] } = {
      pricingSnapshot: null,
      failure: null,
    };
    try {
      facts = (await pay.paymentFacts?.(view.id)) ?? facts;
    } catch (err) {
      if (!afterCommit) throw err;
      logPaymentFactsReadFailure(view.id);
    }
    const out = toPaymentOut(view);
    return {
      ...out,
      railRef: railRefFor(out.railRef, audience),
      pricingSnapshot: projectPricingSnapshot(facts.pricingSnapshot, audience),
      failure: facts.failure,
    };
  };

  const settlementDetailOut = (row: Parameters<typeof toSettlementDetail>[0], audience: MerchantReadAudience): SettlementDetailOut => {
    const detail = toSettlementDetail(row);
    return { ...detail, pricingSnapshot: projectPricingSnapshot(detail.pricingSnapshot, audience) };
  };

  const paymentPrivacy = portalSql ? new PaymentPrivacy(portalSql) : null;
  const railRefFor = (ref: string | null, audience: MerchantReadAudience) => (seesClearRailRef(audience) ? ref : maskRailRef(ref));

  const portal =
    portalSql && teamReads
      ? merchantPortalExtensions({ sql: portalSql, pay, trees, team: teamReads, approvals, terms: merchantTerms })
      : null;

  return router({
    health: publicProcedure
      .output(z.object({ ok: z.literal(true), service: z.string(), rails: z.array(z.string()) }))
      .query(() => ({ ok: true as const, service: 'svc-pay', rails: rails.ids() })),

    resolveLink: mountRecord(
      PAY_RESOLVE_LINK,
      ({ input }) =>
        wrap(async () => {
          const link = await pay.resolvePaymentLink(input.token);
          return { ...link, checkoutConfig: jsonRecordSchema.parse(link.checkoutConfig) };
        }),
      payRefusal,
    ),

    checkout: router({
      open: mountRecord(
        PAY_CHECKOUT_OPEN,
        ({ input }) =>
          wrap(async () => {
            const { sessionToken, session } = await pay.openCheckoutSession({
              linkToken: input.token,
              amount: input.amount === undefined ? undefined : parseAmount(input.amount),
              assetId: input.assetId,
              geoCountry: input.geoCountry,
              method: input.method,
              payerName: input.payerName,
            });
            return { sessionToken, session };
          }),
        payRefusal,
      ),

      status: mountRecord(PAY_CHECKOUT_STATUS, ({ input }) => wrap(() => pay.getCheckoutSession(input.sessionToken)), payRefusal),
    }),

    railHealth: mountRecord(
      PAY_RAIL_HEALTH,
      async ({ ctx }) => {
        const onTeam = async () =>
          portalSql
            ? (
                await portalSql`SELECT 1 FROM pay.merchant_team_members WHERE user_id = ${ctx.principal.userId} AND status = 'active' LIMIT 1`
              ).length > 0
            : false;
        if (!hasScope(ctx.principal.scopes, 'pay:read') && !(await pay.getMerchantByUserId(ctx.principal.userId)) && !(await onTeam())) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'pay.merchant_not_found' });
        }
        return rails.health().map((h) => ({
          id: h.id,
          capabilities: [...h.capabilities],
          mode: h.mode,
          usable: h.usable,
          healthy: h.healthy,
          latencyMs: h.latencyMs,
          reason: h.reason,
        }));
      },
      payRefusal,
    ),

    merchant: router({
      ...portal?.merchant,
      create: mountRecord(
        PAY_MERCHANT_CREATE,
        ({ ctx, input }) =>
          wrap(async () => {
            const userId = ctx.principal?.userId;
            if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
            if (!starterFee) {
              throw new PayError(
                'The starter fee is not published. An account cannot be opened until it is.',
                'pay.starter_fee_unpublished',
              );
            }
            const merchant = await pay.createMerchant({
              userId,
              mode: 'gateway',
              pricing: { feeBps: starterFee.bps },
              settlementPrefs: input.settlementPrefs,
              displayName: input.displayName,
              legalName: input.legalName,
            });
            if (portalSql) await new OnboardingDraftStore(portalSql).clear(userId).catch(() => undefined);
            return { id: merchant.id, userId: merchant.userId, mode: merchant.mode, feeBps: merchant.pricing.feeBps ?? null };
          }),
        payRefusal,
      ),

      setPayoutDestination: mountRecord(
        PAY_MERCHANT_SET_PAYOUT_DESTINATION,
        ({ ctx, input }) => wrap(async () => setDestination(ctx.principal, input)),
        payRefusal,
      ),

      me: mountRecord(
        PAY_MERCHANT_ME,
        ({ ctx }) =>
          wrap(async () => {
            const userId = ctx.principal?.userId;
            if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
            const merchant = await pay.getMerchantByUserId(userId);
            if (!merchant) return null;
            const fee = merchantFeeView(merchant.pricing, starterFee);
            return {
              id: merchant.id,
              userId: merchant.userId,
              mode: merchant.mode,
              status: merchant.status,
              kybStatus: merchant.kybStatus,
              kybRef: merchant.kybRef,
              feeBps: fee.feeBps,
              starterFee: fee.starterFee,
            };
          }),
        payRefusal,
      ),

      starterFee: mountRecord(PAY_MERCHANT_STARTER_FEE, () => ({ starterFee }), payRefusal),

      onboardingDraft: mountRecord(
        PAY_MERCHANT_ONBOARDING_DRAFT,
        ({ ctx }) =>
          wrap(async () => {
            const userId = ctx.principal?.userId;
            if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
            if (!portalSql) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'pay.onboarding_draft_unavailable' });
            return new OnboardingDraftStore(portalSql).get(userId);
          }),
        payRefusal,
      ),

      saveOnboardingDraft: mountRecord(
        PAY_MERCHANT_SAVE_ONBOARDING_DRAFT,
        ({ ctx, input }) =>
          wrap(async () => {
            const userId = ctx.principal?.userId;
            if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
            if (!portalSql) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'pay.onboarding_draft_unavailable' });
            return new OnboardingDraftStore(portalSql).save(userId, input.fields, input.seq);
          }),
        payRefusal,
      ),

      submitKyb: mountRecord(
        PAY_MERCHANT_SUBMIT_KYB,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.submitKyb');
            const merchant = await pay.submitKyb({ ...input, actor: { id: ctx.principal.userId, scope: 'pay:onboard' } });
            return { id: merchant.id, kybStatus: merchant.kybStatus, kybRef: merchant.kybRef };
          }),
        payRefusal,
      ),

      decideKyb: scopedProcedure('admin:compliance', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            decision: z.enum(['approved', 'rejected']),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .output(
          z.object({
            id: z.string().guid(),
            kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
            kybRef: z.string().nullable(),
            confirmOperatorId: z.string(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            requireMfa(ctx.principal);
            readApprovalIds(input);
            if (!portalSql) {
              throw new PayError('KYB decide cannot bind the merchant profile', 'pay.kyb_profile_unbound');
            }
            const binding = await loadKybDecisionBinding(portalSql, input.merchantId);
            if (!binding) throw new PayError(`Merchant ${input.merchantId} not found`, 'pay.merchant_not_found');
            let confirmOperatorId = '';
            const merchant = await pay.decideKyb({
              merchantId: input.merchantId,
              decision: input.decision,
              actor: { id: ctx.principal.userId, scope: 'admin:compliance' },
              identityHash: binding.identityHash,
              beforeWrite: async () => {
                confirmOperatorId = await consumePayApproval(
                  approvals,
                  input,
                  PAY_MERCHANT_DECIDE_KYB,
                  kybApprovalFields({
                    merchantId: binding.merchantId,
                    decision: input.decision,
                    identityHash: binding.identityHash,
                  }),
                );
              },
            });
            return { id: merchant.id, kybStatus: merchant.kybStatus, kybRef: merchant.kybRef, confirmOperatorId };
          }),
        ),

      decideKybStub: scopedProcedure('pay:write', { module: 'pay' })
        .input(z.object({ merchantId: z.string().guid(), decision: z.enum(['approved', 'rejected']) }))
        .output(
          z.object({
            id: z.string().guid(),
            kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
            kybRef: z.string().nullable(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.decideKybStub');
            const merchant = await pay.decideKybStub({ ...input, actor: { id: ctx.principal.userId, scope: 'pay:write' } });
            return { id: merchant.id, kybStatus: merchant.kybStatus, kybRef: merchant.kybRef };
          }),
        ),

      profile: mountRecord(
        PAY_MERCHANT_PROFILE,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.profile');
            return pay.createProfile(input);
          }),
        payRefusal,
      ),

      checkoutSettings: router({
        get: mountRecord(
          PAY_MERCHANT_CHECKOUT_SETTINGS_GET,
          ({ ctx, input }) =>
            wrap(async () => {
              const audience = await assertRead(
                ctx.principal?.userId,
                input.merchantId,
                'trpc.merchant.checkoutSettings.get',
                'profile.read',
              );
              const stored = await pay.getCheckoutSettings(input.merchantId);
              if (stored.status !== 'configured') return stored;
              const settings = { ...stored, checkoutConfig: jsonRecordSchema.parse(stored.checkoutConfig) };
              if (seesFullPricing(audience)) return { ...settings, feeRouting: jsonRecordSchema.parse(stored.feeRouting) };
              return { ...settings, feeRouting: null };
            }),
          payRefusal,
        ),
      }),

      createLink: mountRecord(
        PAY_MERCHANT_CREATE_LINK,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.createLink');
            if (input.idempotencyKey !== undefined) {
              const key = input.idempotencyKey.trim();
              if (!key || key.length > 255) {
                throw new PayError('Idempotency-Key must be 1 to 255 characters. Nothing was written.', 'pay.idempotency_required');
              }
            }
            const link = await pay.createPaymentLink({
              merchantId: input.merchantId,
              label: input.label,
              profileId: input.profileId,
              amount: input.amount === undefined ? undefined : parseAmount(input.amount),
              currency: input.currency,
              ...(input.priceId !== undefined ? { priceId: input.priceId } : {}),
              expiresAt: input.expiresAt ? new Date(input.expiresAt) : undefined,
              maxUses: input.maxUses,
              idempotencyKey: input.idempotencyKey,
              ...(input.confirmation ? { confirmation: input.confirmation } : {}),
            });
            return { ...link, expiresAt: link.expiresAt.toISOString() };
          }),
        payRefusal,
      ),

      listLinks: mountRecord(
        PAY_MERCHANT_LIST_LINKS,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.listLinks');
            return pay.listPaymentLinks(input.merchantId, input);
          }),
        payRefusal,
      ),

      getLink: mountRecord(
        PAY_MERCHANT_GET_LINK,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.getLink');
            return pay.getPaymentLink(input.merchantId, input.linkId);
          }),
        payRefusal,
      ),

      deactivateLink: mountRecord(
        PAY_MERCHANT_DEACTIVATE_LINK,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.deactivateLink');
            return pay.deactivatePaymentLink(input.merchantId, input.linkId, input.message);
          }),
        payRefusal,
      ),

      /**
       * What we owe this merchant but have not settled, and the settled proceeds
       * they can pay out. Not the owner's trading balance. Both read from the
       * LEDGER, not from svc-pay's tables —
       * the two are independent on purpose, which is what makes reconciliation
       * meaningful (Doctrine §0.6).
       */
      balances: mountRecord(
        PAY_MERCHANT_BALANCES,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.balances');
            return {
              clearing: formatAmount(await pay.clearingBalance(input.merchantId, input.assetId)),
              available: formatAmount(await pay.merchantBalance(input.merchantId, input.assetId)),
            };
          }),
        payRefusal,
      ),

      payoutDestinations: router({
        change: scopedProcedure('pay:write', { module: 'pay' })
          .input(
            z.object({
              merchantId: z.string().guid(),
              railId: z.string().min(1),
              kind: z.string().min(1),
              ref: z.string().min(1),
              stepUpApprovalId: z.string().max(128).nullish(),
            }),
          )
          .output(
            z.object({
              kind: z.string(),
              ref: z.string(),
              railId: z.string(),
              status: z.enum(['held', 'active', 'pending']),
              activatesAt: z.string().nullable(),
            }),
          )
          .mutation(({ ctx, input }) => wrap(async () => setDestination(ctx.principal, input))),
        add: mountRecord(
          PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD,
          ({ ctx, input }) => wrap(async () => addDestination(ctx.principal, input)),
          payRefusal,
        ),
        cancelHold: mountRecord(
          PAY_MERCHANT_PAYOUT_DESTINATIONS_CANCEL_HOLD,
          ({ ctx, input }) =>
            wrap(async () =>
              destinationChange.cancelHold({
                caller: destinationCaller(ctx.principal),
                merchantId: input.merchantId,
                destinationId: input.destinationId,
              }),
            ),
          payRefusal,
        ),
        list: mountRecord(
          PAY_MERCHANT_PAYOUT_DESTINATIONS_LIST,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.merchant.payoutDestinations.list', 'settlements.read');
              return pay.listPayoutDestinations(input);
            }),
          payRefusal,
        ),
        setDefault: mountRecord(
          PAY_MERCHANT_PAYOUT_DESTINATIONS_SET_DEFAULT,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.payoutDestinations.setDefault');
              return pay.setDefaultPayoutDestination(input);
            }),
          payRefusal,
        ),
        remove: mountRecord(
          PAY_MERCHANT_PAYOUT_DESTINATIONS_REMOVE,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.merchant.payoutDestinations.remove');
              return pay.removePayoutDestination(input);
            }),
          payRefusal,
        ),
      }),

      statement: router({
        list: mountRecord(
          PAY_MERCHANT_STATEMENT_LIST,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.payment.list', 'payments.read');
              await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.settlement.list', 'settlements.read');
              return pay.listStatement(input);
            }),
          payRefusal,
        ),
      }),
    }),

    ...(portal ? { merchantAnalytics: portal.merchantAnalytics } : {}),

    payment: router({
      ...paymentPrivacyProcedures(portalSql, paymentPrivacy),
      create: mountRecord(
        PAY_PAYMENT_CREATE,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.payment.create');
            return paymentOut(
              await pay.createPayment({
                ...input,
                profileId: input.profileId ?? null,
                amount: parseAmount(input.amount),
                identityAuthority: credentialAuthority(ctx.principal),
                ...sandboxKeyEnv(ctx.principal),
              }),
              'owner',
              true,
            );
          }),
        payRefusal,
      ),

      authorize: mountRecord(
        PAY_PAYMENT_AUTHORIZE,
        ({ ctx, input }) =>
          wrap(async () => {
            const payment = await pay.getPayment(input.paymentId);
            await assertPaymentAccess(ctx.principal?.userId, input.paymentId, payment.merchantId, 'trpc.payment.authorize');
            assertSandboxKeyDoesNotLookLive(ctx.principal?.key_env, payment.railAdapter);
            return paymentOut(
              await pay.authorize(input.paymentId, { identityAuthority: credentialAuthority(ctx.principal) }),
              'owner',
              true,
            );
          }),
        payRefusal,
      ),

      capture: mountRecord(
        PAY_PAYMENT_CAPTURE,
        ({ ctx, input }) =>
          wrap(async () => {
            const payment = await pay.getPayment(input.paymentId);
            await assertPaymentAccess(ctx.principal?.userId, input.paymentId, payment.merchantId, 'trpc.payment.capture');
            assertSandboxKeyDoesNotLookLive(ctx.principal?.key_env, payment.railAdapter);
            return paymentOut(
              await pay.capture(input.paymentId, {
                ...(input.amount === undefined ? {} : { amount: parseAmount(input.amount) }),
                identityAuthority: credentialAuthority(ctx.principal),
                ...sandboxKeyEnv(ctx.principal),
              }),
              'owner',
              true,
            );
          }),
        payRefusal,
      ),

      refund: mountRecord(
        PAY_PAYMENT_REFUND,
        ({ ctx, input }) =>
          wrap(async () => {
            const payment = await pay.getPayment(input.paymentId);
            await assertPaymentAccess(ctx.principal?.userId, input.paymentId, payment.merchantId, 'trpc.payment.refund');
            assertSandboxKeyDoesNotLookLive(ctx.principal?.key_env, payment.railAdapter);
            return paymentOut(
              await pay.refund(input.paymentId, parseAmount(input.amount), {
                refundId: input.refundId,
                identityAuthority: credentialAuthority(ctx.principal),
                ...sandboxKeyEnv(ctx.principal),
              }),
              'owner',
              true,
            );
          }),
        payRefusal,
      ),

      get: mountRecord(
        PAY_PAYMENT_GET,
        ({ ctx, input }) =>
          wrap(async () => {
            const payment = await pay.getPayment(input.paymentId);
            const audience = await assertPaymentRead(ctx.principal.userId, input.paymentId, payment.merchantId);
            assertSandboxKeyDoesNotLookLive(ctx.principal.key_env, payment.railAdapter);
            const [attempts, confirmations] = await Promise.all([
              pay.listPaymentAttempts(input.paymentId),
              payment.status === 'created' ? pay.paymentConfirmations(input.paymentId) : null,
            ]);
            const body = await paymentOut(payment, audience, false);
            return { ...body, attempts: attempts.map((a) => ({ ...a, railRef: railRefFor(a.railRef, audience) })), confirmations };
          }),
        payRefusal,
      ),

      list: mountRecord(
        PAY_PAYMENT_LIST,
        ({ ctx, input }) =>
          wrap(async () => {
            const audience = await assertRead(ctx.principal.userId, input.merchantId, 'trpc.payment.list', 'payments.read');
            const page = await pay.listPayments({
              ...input,
              ...(ctx.principal.key_env === 'sandbox' ? { railMode: 'sandbox' as const } : {}),
              searchRailRef: seesClearRailRef(audience),
            });
            const emails = paymentPrivacy
              ? await paymentPrivacy.maskedEmails(
                  input.merchantId,
                  page.items.map((item) => item.id),
                )
              : new Map<string, string>();
            return {
              items: page.items.map((item) => {
                const out = toPaymentOut(item);
                return {
                  ...out,
                  railRef: railRefFor(out.railRef, audience),
                  customerEmail: emails.get(item.id) ?? null,
                  pricingSnapshot: projectPricingSnapshot(item.pricingSnapshot, audience),
                  failure: item.failure,
                };
              }),
              nextCursor: page.nextCursor,
              summary: page.summary,
            };
          }),
        payRefusal,
      ),

      history: mountRecord(
        PAY_PAYMENT_HISTORY,
        ({ ctx, input }) =>
          wrap(async () => {
            const payment = await pay.getPayment(input.paymentId);
            const audience = await assertPaymentRead(ctx.principal.userId, input.paymentId, payment.merchantId);
            assertSandboxKeyDoesNotLookLive(ctx.principal.key_env, payment.railAdapter);
            const events = await pay.history(input.paymentId, input.limit);
            if (audience === 'owner') {
              return events.map((e) => ({
                id: e.id,
                event: e.event,
                payload: jsonRecordSchema.parse(e.payload),
                railEventId: e.railEventId,
                ts: e.ts.toISOString(),
              }));
            }
            return events.map((e) => projectTeamHistoryEvent(e));
          }),
        payRefusal,
      ),

      refunds: router({
        list: mountRecord(
          PAY_PAYMENT_REFUNDS_LIST,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.payment.refunds.list', 'payments.read');
              return pay.listRefunds(input);
            }),
          payRefusal,
        ),

        get: mountRecord(
          PAY_PAYMENT_REFUNDS_GET,
          ({ ctx, input }) =>
            wrap(async () => {
              const located = await pay.locateRefund(input.refundEventId);
              await refuseAsMissing(
                assertRead(ctx.principal.userId, located.merchantId, 'trpc.payment.refunds.get', 'payments.read'),
                () => new PayError(`Refund ${input.refundEventId} not found`, 'pay.refund_not_found'),
              );
              return pay.readRefund(input.refundEventId);
            }),
          payRefusal,
        ),
      }),
    }),

    settlement: router({
      run: mountRecord(
        PAY_SETTLEMENT_RUN,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.settlement.run');
            return toSettlementOut(await pay.settleWindow({ ...input, ...sandboxKeyEnv(ctx.principal) }));
          }),
        payRefusal,
      ),

      payout: mountRecord(
        PAY_SETTLEMENT_PAYOUT,
        ({ ctx, input }) =>
          wrap(async () => {
            const settlement = await pay.getSettlement(input.settlementId);
            await assertSettlementAccess(ctx.principal?.userId, input.settlementId, settlement.merchantId, 'trpc.settlement.payout');
            if (input.destination !== undefined) {
              throw new PayError('A payout cannot name a destination', 'pay.payout_destination_not_allowed');
            }
            return toSettlementOut(
              await pay.payoutSettlement({
                settlementId: input.settlementId,
                railId: input.railId,
                identityAuthority: credentialAuthority(ctx.principal),
                ...sandboxKeyEnv(ctx.principal),
              }),
            );
          }),
        payRefusal,
      ),

      get: mountRecord(
        PAY_SETTLEMENT_GET,
        ({ ctx, input }) =>
          wrap(async () => {
            const settlement = pay.readSettlement
              ? await pay.readSettlement(input.settlementId)
              : await pay.getSettlement(input.settlementId);
            const audience = await assertSettlementRead(ctx.principal.userId, input.settlementId, settlement.merchantId);
            return settlementDetailOut(settlement, audience);
          }),
        payRefusal,
      ),

      list: mountRecord(
        PAY_SETTLEMENT_LIST,
        ({ ctx, input }) =>
          wrap(async () => {
            const audience = await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.settlement.list', 'settlements.read');
            const page = await pay.listSettlements(input);
            return { items: page.items.map((item) => settlementDetailOut(item, audience)), nextCursor: page.nextCursor };
          }),
        payRefusal,
      ),

      clearing: mountRecord(
        PAY_SETTLEMENT_CLEARING,
        ({ ctx, input }) =>
          wrap(async () => {
            await assertRead(ctx.principal?.userId, input.merchantId, 'trpc.settlement.list', 'settlements.read');
            return { held: await pay.heldClearing(input.merchantId, input.assetId) };
          }),
        payRefusal,
      ),

      lines: mountRecord(
        PAY_SETTLEMENT_LINES,
        ({ ctx, input }) =>
          wrap(async () => {
            const settlement = await pay.getSettlement(input.settlementId);
            await assertSettlementRead(ctx.principal.userId, input.settlementId, settlement.merchantId);
            const page = await pay.listSettlementLines(input);
            return {
              items: page.items.map((line) => ({
                paymentId: line.paymentId,
                amount: line.amount === null ? null : formatAmount(line.amount),
                assetId: line.assetId,
                createdAt: line.createdAt.toISOString(),
                includedAmountKnown: line.includedAmountKnown,
              })),
              nextCursor: page.nextCursor,
            };
          }),
        payRefusal,
      ),

      release: mountRecord(
        PAY_SETTLEMENT_RELEASE,
        ({ ctx, input }) =>
          wrap(async () => {
            const settlement = await pay.getSettlement(input.settlementId);
            await assertSettlementAccess(ctx.principal?.userId, input.settlementId, settlement.merchantId, 'trpc.settlement.release');
            return toSettlementOut(await pay.releasePendingSettlement(input));
          }),
        payRefusal,
      ),

      lifecycle: mountRecord(
        PAY_SETTLEMENT_LIFECYCLE,
        ({ ctx, input }) =>
          wrap(async () => {
            const settlement = await pay.getSettlement(input.settlementId);
            await assertSettlementRead(ctx.principal.userId, input.settlementId, settlement.merchantId);
            return pay.readPayoutLifecycle(input.settlementId);
          }),
        payRefusal,
      ),
    }),

    routing: router({
      policy: publicProcedure.query(() => describeRoutingPolicy()),

      assertInputs: publicProcedure
        .input(
          z.object({
            required: z.array(z.enum(['geo', 'method', 'risk'])),
            geoCountry: z.string().nullable().optional(),
            method: z.string().nullable().optional(),
            riskBand: z.string().nullable().optional(),
          }),
        )
        .output(z.object({ ok: z.literal(true) }))
        .query(({ input }) => {
          try {
            assertRoutingInputsPresent(
              { required: input.required },
              {
                geoCountry: input.geoCountry,
                method: input.method,
                riskBand: input.riskBand,
              },
            );
            return { ok: true as const };
          } catch (e) {
            if (e instanceof RoutingInputError) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: `${e.code}: ${e.message}`,
                cause: e,
              });
            }
            throw e;
          }
        }),

      select: publicProcedure
        .input(
          z.object({
            geoCountry: z.string().nullable().optional(),
            method: z.string().nullable().optional(),
            riskBand: z.string().nullable().optional(),
            preference: z.array(z.string().min(1)).min(1),
            policy: z.enum(['live-only', 'allow-sandbox']).default('allow-sandbox'),
            profiles: z
              .array(
                z.object({
                  railId: z.string().min(1),
                  methods: z.array(z.string()).optional(),
                  countries: z.array(z.string()).optional(),
                  riskBands: z.array(z.string()).optional(),
                }),
              )
              .optional(),
          }),
        )
        .output(
          z.object({
            chosenRailId: z.string(),
            inputs: z.object({
              geoCountry: z.string(),
              method: z.string(),
              riskBand: z.string(),
            }),
            considered: z.array(
              z.object({
                railId: z.string(),
                outcome: z.enum(['chosen', 'skipped']),
                reason: z.string().optional(),
              }),
            ),
            decision: z.record(z.string(), z.unknown()),
          }),
        )
        .query(({ input }) => {
          try {
            const profiles: readonly RailRoutingProfile[] = input.profiles ?? REFERENCE_RAIL_ROUTING_PROFILES;
            const decision = selectSmartCheckoutRail({
              inputs: {
                geoCountry: input.geoCountry,
                method: input.method,
                riskBand: input.riskBand,
              },
              preference: input.preference,
              profiles,
              rails,
              policy: input.policy,
            });
            return {
              chosenRailId: decision.chosenRailId,
              inputs: decision.inputs,
              considered: decision.considered.map((e) =>
                e.outcome === 'chosen'
                  ? { railId: e.railId, outcome: e.outcome as 'chosen' }
                  : { railId: e.railId, outcome: e.outcome as 'skipped', reason: e.reason },
              ),
              decision: toRoutingDecisionRecord(decision),
            };
          } catch (e) {
            if (e instanceof RoutingInputError) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: `${e.code}: ${e.message}`,
                cause: e,
              });
            }
            if (e instanceof SmartRoutingNoRailError) {
              throw new TRPCError({
                code: 'PRECONDITION_FAILED',
                message: `${e.code}: ${e.message}`,
                cause: e,
              });
            }
            throw e;
          }
        }),
    }),

    fraud: router({
      policy: publicProcedure.query(() => describeFraudPolicy()),

      evaluate: publicProcedure
        .input(
          z.object({
            merchantId: z.string().min(1),
            amount: amountSchema,
            assetId: assetIdSchema,
            ip: z.string().nullable().optional(),
            deviceId: z.string().nullable().optional(),
            recentPaymentCount: z.number().int().min(0).optional(),
            recentVolume: amountSchema.optional(),
            baselineAmount: amountSchema.nullable().optional(),
            thresholds: z
              .object({
                maxPaymentsInWindow: z.number().int().min(0).optional(),
                maxVolumeInWindow: amountSchema.optional(),
                amountAnomalyMultiplier: z.number().int().min(2).optional(),
                velocityCountAction: z.enum(['review', 'decline']).optional(),
                velocityVolumeAction: z.enum(['review', 'decline']).optional(),
                amountAnomalyAction: z.enum(['review', 'decline']).optional(),
              })
              .optional(),
            blocklists: z
              .object({
                ips: z.array(z.string()).optional(),
                devices: z.array(z.string()).optional(),
              })
              .optional(),
            enabled: z
              .object({
                velocity_count: z.boolean().optional(),
                velocity_volume: z.boolean().optional(),
                amount_anomaly: z.boolean().optional(),
                blocklist_ip: z.boolean().optional(),
                blocklist_device: z.boolean().optional(),
              })
              .optional(),
          }),
        )
        .output(
          z.object({
            outcome: z.enum(['allow', 'review', 'decline']),
            reasons: z.array(z.object({ ruleId: z.string(), detail: z.string() })),
            skippedDisabled: z.array(z.string()),
          }),
        )
        .query(({ input }) => {
          const decision = evaluateFraud({
            merchantId: input.merchantId,
            amount: input.amount,
            assetId: input.assetId,
            ip: input.ip,
            deviceId: input.deviceId,
            recentPaymentCount: input.recentPaymentCount,
            recentVolume: input.recentVolume,
            baselineAmount: input.baselineAmount,
            thresholds: input.thresholds,
            blocklists: input.blocklists
              ? {
                  ips: input.blocklists.ips,
                  devices: input.blocklists.devices,
                }
              : undefined,
            enabled: input.enabled,
          });
          return {
            outcome: decision.outcome,
            reasons: decision.reasons.map((r) => ({ ruleId: r.ruleId, detail: r.detail })),
            skippedDisabled: [...decision.skippedDisabled],
          };
        }),

      enqueueReview: scopedProcedure('pay:write', { module: 'pay' })
        .input(
          z.object({
            id: z.string().min(1),
            merchantId: z.string().min(1),
            amount: amountSchema,
            assetId: assetIdSchema,
            paymentId: z.string().guid().nullable().optional(),
            recentPaymentCount: z.number().int().min(0).optional(),
            recentVolume: amountSchema.optional(),
            baselineAmount: amountSchema.nullable().optional(),
            thresholds: z
              .object({
                maxPaymentsInWindow: z.number().int().min(0).optional(),
                maxVolumeInWindow: amountSchema.optional(),
                amountAnomalyMultiplier: z.number().int().min(2).optional(),
                velocityCountAction: z.enum(['review', 'decline']).optional(),
                velocityVolumeAction: z.enum(['review', 'decline']).optional(),
                amountAnomalyAction: z.enum(['review', 'decline']).optional(),
              })
              .optional(),
            blocklists: z
              .object({
                ips: z.array(z.string()).optional(),
                devices: z.array(z.string()).optional(),
              })
              .optional(),
            enabled: z
              .object({
                velocity_count: z.boolean().optional(),
                velocity_volume: z.boolean().optional(),
                amount_anomaly: z.boolean().optional(),
                blocklist_ip: z.boolean().optional(),
                blocklist_device: z.boolean().optional(),
              })
              .optional(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            await assertAccess(ctx.principal?.userId, input.merchantId, 'trpc.fraud.enqueueReview');
            if (input.paymentId) {
              const payment = await pay.getPayment(input.paymentId);
              if (payment.merchantId !== input.merchantId) {
                throw new PayError(`Payment ${input.paymentId} not found`, 'pay.payment_not_found');
              }
            }
            try {
              const decision = evaluateFraud({
                merchantId: input.merchantId,
                amount: input.amount,
                assetId: input.assetId,
                recentPaymentCount: input.recentPaymentCount,
                recentVolume: input.recentVolume,
                baselineAmount: input.baselineAmount,
                thresholds: input.thresholds,
                blocklists: input.blocklists,
                enabled: input.enabled,
              });
              const c = fraudReviews
                ? await fraudReviews.enqueue({
                    id: input.id,
                    merchantId: input.merchantId,
                    amount: input.amount,
                    assetId: input.assetId,
                    paymentId: input.paymentId ?? null,
                    decision,
                    createdBy: ctx.principal?.userId ?? 'fraud.enqueue',
                  })
                : defaultFraudReviewQueue.enqueue({
                    id: input.id,
                    merchantId: input.merchantId,
                    amount: input.amount,
                    assetId: input.assetId,
                    paymentId: input.paymentId ?? null,
                    decision,
                    createdBy: ctx.principal?.userId ?? 'fraud.enqueue',
                  });
              return {
                id: c.id,
                status: c.status,
                merchantId: c.merchantId,
                paymentId: c.paymentId,
                reasons: reviewReasons(c),
              };
            } catch (e) {
              if (e instanceof FraudReviewError) {
                throw new TRPCError({
                  code: e.code === 'pay.fraud_review_not_found' ? 'NOT_FOUND' : 'BAD_REQUEST',
                  message: `${e.code}: ${e.message}`,
                  cause: e,
                });
              }
              throw e;
            }
          }),
        ),

      listOpenReviews: mountRecord(
        PAY_FRAUD_LIST_OPEN_REVIEWS,
        async ({ input }) => {
          try {
            const rows = fraudReviews
              ? await fraudReviews.listOpen(input?.merchantId, input?.limit)
              : defaultFraudReviewQueue.listOpen(input?.merchantId, input?.limit);
            return rows.map((c) => ({
              id: c.id,
              merchantId: c.merchantId,
              paymentId: c.paymentId,
              paymentRef: c.paymentRef,
              amount: c.amount,
              assetId: c.assetId,
              status: c.status,
              reason: c.reason,
              createdAt: c.createdAt,
              reasons: reviewReasons(c),
              claimedBy: c.claimedBy,
              claimedAt: c.claimedAt,
            }));
          } catch (e) {
            if (e instanceof FraudReviewError) {
              throw new TRPCError({
                code: e.code === 'pay.fraud_review_list_limit_unset' ? 'PRECONDITION_FAILED' : 'BAD_REQUEST',
                message: `${e.code}: ${e.message}`,
                cause: e,
              });
            }
            throw e;
          }
        },
        payRefusal,
      ),

      claimReview: scopedProcedure('admin:treasury', { module: 'pay' })
        .input(z.object({ id: z.string().min(1) }))
        .mutation(async ({ ctx, input }) => {
          try {
            const c = fraudReviews
              ? await fraudReviews.claim({ id: input.id, actorId: ctx.principal.userId })
              : defaultFraudReviewQueue.claim({ id: input.id, actorId: ctx.principal.userId });
            return { id: c.id, status: c.status, claimedBy: c.claimedBy, claimedAt: c.claimedAt };
          } catch (e) {
            if (e instanceof FraudReviewError) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: `${e.code}: ${e.message}`, cause: e });
            }
            throw e;
          }
        }),

      resolveReview: scopedProcedure('admin:treasury', { module: 'pay' })
        .input(
          z.object({
            id: z.string().min(1),
            outcome: z.enum(['allow', 'decline']),
            note: z.string().max(500).nullable().optional(),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .mutation(async ({ ctx, input }) => {
          try {
            const wanted = input.outcome === 'allow' ? 'allowed' : 'declined';
            const existing = fraudReviews ? await fraudReviews.get(input.id) : defaultFraudReviewQueue.get(input.id);
            if (existing && (existing.status === 'allowed' || existing.status === 'declined')) {
              if (existing.status !== wanted) {
                throw new FraudReviewError(`Fraud review ${input.id} is already ${existing.status}`, 'pay.fraud_review_closed');
              }
              return {
                id: existing.id,
                status: existing.status,
                resolvedBy: existing.resolvedBy,
                resolvedAt: existing.resolvedAt,
                confirmOperatorId: existing.resolvedBy,
              };
            }
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.fraud_resolve_review',
              fraudResolveReviewFields({ id: input.id, outcome: input.outcome, note: input.note }),
            );
            const c = fraudReviews
              ? await fraudReviews.resolve({
                  id: input.id,
                  outcome: input.outcome,
                  actorId: ctx.principal.userId,
                  note: input.note,
                })
              : defaultFraudReviewQueue.resolve({
                  id: input.id,
                  outcome: input.outcome,
                  actorId: ctx.principal.userId,
                  note: input.note,
                });
            return {
              id: c.id,
              status: c.status,
              resolvedBy: c.resolvedBy,
              resolvedAt: c.resolvedAt,
              confirmOperatorId,
            };
          } catch (e) {
            if (e instanceof DualControlError || e instanceof ActionApprovalConsumeError) {
              throw new TRPCError({ code: 'PRECONDITION_FAILED', message: e.message, cause: e });
            }
            if (e instanceof FraudReviewError) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: `${e.code}: ${e.message}`, cause: e });
            }
            throw e;
          }
        }),

      openDispute: scopedProcedure('admin:treasury', { module: 'pay' })
        .input(
          z.object({
            disputeId: z.string().min(1),
            paymentId: z.string().guid(),
            merchantId: z.string().guid(),
            amount: amountSchema,
            assetId: assetIdSchema,
            reasonCode: z.string().max(64).nullable().optional(),
            markPaymentDisputed: z.boolean().optional(),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .mutation(async ({ ctx, input }) => {
          try {
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.fraud_open_dispute',
              fraudOpenDisputeFields({
                disputeId: input.disputeId,
                paymentId: input.paymentId,
                merchantId: input.merchantId,
                amount: input.amount,
                assetId: input.assetId,
                reasonCode: input.reasonCode,
                markPaymentDisputed: input.markPaymentDisputed,
              }),
            );
            let marked = false;
            if (input.markPaymentDisputed) {
              await pay.markDisputed(input.paymentId, {
                disputeId: input.disputeId,
                reasonCode: input.reasonCode ?? null,
              });
              marked = true;
            }
            let ledgerRefuse: ChargebackLedgerRefuse | undefined;
            let posted: { txId: string } | undefined;
            if (typeof pay.openChargeback === 'function') {
              try {
                posted = await pay.openChargeback({
                  disputeId: input.disputeId,
                  paymentId: input.paymentId,
                  merchantId: input.merchantId,
                  amount: input.amount,
                  assetId: input.assetId,
                  ...sandboxKeyEnv(ctx.principal),
                });
              } catch (e) {
                if (refusedWith(e, ['ledger.insufficient_funds'])) {
                  throw new TRPCError({
                    code: 'PRECONDITION_FAILED',
                    message: 'pay.chargeback_uncovered: clearing and available cannot cover the chargeback right now; nothing was booked',
                    cause: e,
                  });
                }
                const ref = { disputeId: input.disputeId, paymentId: input.paymentId };
                if (e instanceof PayError && e.code === 'pay.chargeback_plan_conflict') {
                  ledgerRefuse = refuseChargebackPlanConflict(ref);
                } else if (e instanceof PayError && e.code === 'pay.chargeback_shortfall_unfunded') {
                  const openingTxId = openingTxIdFromDetail(e.detail);
                  if (openingTxId) {
                    posted = { txId: openingTxId };
                    ledgerRefuse = refuseChargebackOpeningPostedShortfallUnfunded(ref);
                  } else {
                    ledgerRefuse = refuseChargebackShortfallUnfunded(ref);
                  }
                } else {
                  throw e;
                }
              }
            }
            const ledgerPost = posted?.txId?.trim() ? { txId: posted.txId.trim() } : undefined;
            const c = await disputeCases.open({
              disputeId: input.disputeId,
              paymentId: input.paymentId,
              merchantId: input.merchantId,
              amount: input.amount,
              assetId: input.assetId,
              reasonCode: input.reasonCode,
              paymentMarkedDisputed: marked,
              ledgerPost,
              ledgerRefuse,
            });
            return {
              disputeId: c.disputeId,
              status: c.status,
              ledgerWire: c.ledgerWire,
              ledgerTxId: c.ledgerTxId,
              ledgerRefuseCode: c.ledgerRefuse?.code ?? null,
              ledgerSocket: c.ledgerRefuse?.socket ?? null,
              paymentMarkedDisputed: c.paymentMarkedDisputed,
              confirmOperatorId,
            };
          } catch (e) {
            if (e instanceof DualControlError || e instanceof ActionApprovalConsumeError) {
              throw new TRPCError({ code: 'PRECONDITION_FAILED', message: e.message, cause: e });
            }
            if (
              e instanceof PayError &&
              (e.code === 'pay.chargeback_plan_conflict' ||
                e.code === 'pay.chargeback_shortfall_unfunded' ||
                e.code === 'pay.chargeback_ledger_failed')
            ) {
              throw toTrpcError(e);
            }
            if (e instanceof DisputeCaseError || e instanceof PayError) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: `${'code' in e ? e.code : 'pay.error'}: ${e.message}`,
                cause: e,
              });
            }
            throw e;
          }
        }),

      contestDispute: scopedProcedure('admin:treasury', { module: 'pay' })
        .input(
          z.object({
            disputeId: z.string().min(1),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .mutation(async ({ ctx, input }) => {
          try {
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.fraud_contest_dispute',
              fraudContestDisputeFields({ disputeId: input.disputeId }),
            );
            const c = await disputeCases.contest(input.disputeId);
            return {
              disputeId: c.disputeId,
              status: c.status,
              ledgerWire: c.ledgerWire,
              ledgerTxId: c.ledgerTxId,
              ledgerRefuseCode: c.ledgerRefuse?.code ?? null,
              ledgerSocket: c.ledgerRefuse?.socket ?? null,
              confirmOperatorId,
            };
          } catch (e) {
            if (e instanceof DualControlError || e instanceof ActionApprovalConsumeError) {
              throw new TRPCError({ code: 'PRECONDITION_FAILED', message: e.message, cause: e });
            }
            if (e instanceof DisputeCaseError) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: `${e.code}: ${e.message}`, cause: e });
            }
            throw e;
          }
        }),

      getDispute: ownMerchantRead()
        .input(z.object({ disputeId: z.string().min(1) }))
        .query(({ ctx, input }) =>
          wrap(async () => {
            const missing = () => new PayError('Dispute not found', 'pay.dispute_not_found');
            const c = await disputeCases.get(input.disputeId);
            if (!c) throw missing();
            await refuseAsMissing(assertRead(ctx.principal?.userId, c.merchantId, 'trpc.fraud.getDispute', 'payments.read'), missing);
            return {
              disputeId: c.disputeId,
              paymentId: c.paymentId,
              merchantId: c.merchantId,
              amount: c.amount,
              assetId: c.assetId,
              reasonCode: c.reasonCode,
              status: c.status,
              ledgerWire: c.ledgerWire,
              ledgerTxId: c.ledgerTxId,
              ledgerRefuseCode: c.ledgerRefuse?.code ?? null,
              ledgerSocket: c.ledgerRefuse?.socket ?? null,
              openedAt: c.openedAt,
              closedAt: c.closedAt,
            };
          }),
        ),
    }),

    plugins: router({
      policy: publicProcedure.query(() => describePluginsPolicy()),

      publicBase: publicProcedure.output(z.object({ base: z.string() })).query(() => ({
        base: PAY_PUBLIC_API_BASE,
      })),

      cmsStatus: publicProcedure
        .output(
          z.object({
            socket: z.string(),
            shipped: z.boolean(),
            shippedFamily: z.literal('woocommerce'),
            unwiredFamilies: z.array(z.enum(['magento', 'opencart'])),
            families: z.array(
              z.union([
                z.object({
                  family: z.literal('woocommerce'),
                  shipped: z.literal(true),
                  refuse: z.null(),
                }),
                z.object({
                  family: z.enum(['magento', 'opencart']),
                  shipped: z.literal(false),
                  refuse: z.object({
                    status: z.literal('refuse'),
                    code: z.literal('pay.plugin_cms_unwired'),
                    socket: z.string(),
                    family: z.enum(['magento', 'opencart']),
                    shipped: z.literal(false),
                    phpTree: z.literal(false),
                    message: z.string(),
                  }),
                }),
              ]),
            ),
          }),
        )
        .query(() => describeCmsPluginStatus()),
    }),

    deposit: router({
      credit: mountRecord(
        PAY_DEPOSIT_CREDIT,
        ({ ctx, input }) =>
          wrap(async () => {
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.deposit_credit',
              depositCreditFields({
                userId: input.userId,
                assetId: input.assetId,
                amount: input.amount,
                railId: input.railId,
                railRef: input.railRef,
              }),
            );
            return {
              ...toDepositOut(
                await userMoney.credit({
                  userId: input.userId,
                  assetId: input.assetId,
                  amount: parseAmount(input.amount),
                  rail: input.railId,
                  railRef: input.railRef,
                  creditedBy: ctx.principal.userId,
                  ...sandboxKeyEnv(ctx.principal),
                }),
              ),
              confirmOperatorId,
            };
          }),
        payRefusal,
      ),
    }),

    withdrawal: router({
      create: mountRecord(
        PAY_WITHDRAWAL_CREATE,
        ({ ctx, input }) =>
          wrap(async () => {
            const { tag, ...destination } = input.destination;
            await withdrawalApprovals?.assertDirectAllowed({
              userId: ctx.principal.userId,
              assetId: input.assetId,
              amount: parseAmount(input.amount),
              clientRef: input.clientRef,
              destination,
            });
            const request = {
              userId: ctx.principal.userId,
              assetId: input.assetId,
              amount: parseAmount(input.amount),
              destination,
              clientRef: input.clientRef,
              ...sandboxKeyEnv(ctx.principal),
            };
            const internal =
              input.railId === INTERNAL_RAIL ||
              (await userMoney.platformDestination(ctx.principal.userId, destination)).kind !== 'external';
            if (tag !== undefined) await refuseWithdrawalTag(portalSql, input.assetId, internal ? undefined : input.networkId);
            return toWithdrawalOut(
              internal
                ? await userMoney.withdrawInternal(request)
                : await userMoney.withdraw({ ...request, rail: input.railId, networkId: input.networkId, quoteRef: input.quoteRef }),
            );
          }),
        payRefusal,
      ),

      destination: mountRecord(
        PAY_WITHDRAWAL_DESTINATION,
        ({ ctx, input }) => wrap(async () => userMoney.platformDestination(ctx.principal.userId, input.destination)),
        payRefusal,
      ),

      cancel: mountRecord(
        PAY_WITHDRAWAL_CANCEL,
        ({ ctx, input }) =>
          wrap(async () => {
            const canceled = await userMoney.cancelWithdrawal({ userId: ctx.principal.userId, withdrawalId: input.withdrawalId });
            return { ...toWithdrawalOut(canceled), customerStatus: 'canceled' as const, holdReleased: canceled.holdReleased };
          }),
        payRefusal,
      ),

      get: mountRecord(
        PAY_WITHDRAWAL_GET,
        ({ ctx, input }) =>
          wrap(async () => {
            const withdrawal = await userMoney.getWithdrawal(input.withdrawalId);
            if (withdrawal.userId !== ctx.principal.userId) {
              throw new TRPCError({ code: 'FORBIDDEN', message: 'This withdrawal belongs to another account' });
            }
            return toWithdrawalOut(withdrawal);
          }),
        payRefusal,
      ),

      mine: scopedProcedure('trade:read')
        .input(
          z
            .object({
              limit: z.number().int().min(1).max(200).optional(),
            })
            .optional(),
        )
        .output(z.array(withdrawalView))
        .query(({ ctx, input }) =>
          wrap(async () => (await userMoney.listWithdrawals(ctx.principal.userId, input?.limit)).map(toWithdrawalOut)),
        ),

      balance: scopedProcedure('ledger:read')
        .input(z.object({ assetId: assetIdSchema }))
        .output(z.object({ available: amountSchema }))
        .query(({ ctx, input }) =>
          wrap(async () => ({ available: formatAmount(await userMoney.availableBalance(ctx.principal.userId, input.assetId)) })),
        ),

      supportRead: scopedProcedure('support:read')
        .input(z.object({ withdrawalId: z.string().guid() }))
        .output(
          z.object({
            withdrawalId: z.string(),
            userId: z.string(),
            label: z.enum(['irreversible', 'unknown']),
            controls: z.array(z.string()),
            attempts: z.array(z.object({ outcome: z.string(), railRef: z.string().nullable() })),
            status: z.string(),
          }),
        )
        .query(({ ctx, input }) => wrap(async () => userMoney.supportReadWithdrawal(input.withdrawalId, ctx.principal.userId))),

      limits: mountRecord(
        PAY_WITHDRAWAL_LIMITS,
        ({ ctx, input }) => wrap(async () => userMoney.withdrawalAllowance(ctx.principal.userId, input.assetId)),
        payRefusal,
      ),

      tierLimits: mountRecord(PAY_WITHDRAWAL_TIER_LIMITS, () => wrap(async () => userMoney.withdrawalTierLimits()), payRefusal),

      history: mountRecord(
        PAY_WITHDRAWAL_HISTORY,
        ({ ctx, input }) => wrap(async () => userMoney.searchWithdrawals(ctx.principal.userId, input)),
        payRefusal,
      ),

      eligibility: scopedProcedure('trade:read')
        .input(z.object({ assetId: assetIdSchema }).strict())
        .output(
          z.object({
            eligible: z.boolean(),
            checks: z.array(
              z.object({
                reason: z.enum(ELIGIBILITY_REASONS),
                state: z.enum(['clear', 'blocked', 'unwired']),
                detail: z.string().nullable(),
              }),
            ),
          }),
        )
        .query(({ ctx, input }) => wrap(async () => userMoney.withdrawalEligibilityFor(ctx.principal.userId, input.assetId))),

      quote: mountRecord(
        PAY_WITHDRAWAL_QUOTE,
        ({ ctx, input }) =>
          wrap(async () => {
            if (!withdrawalQuotes) throw new WithdrawalQuoteError('withdrawal_quote.unwired', 'quotes need the pay database');
            return withdrawalQuotes.quote(ctx.principal.userId, input);
          }),
        payRefusal,
      ),

      networkRules: mountRecord(
        PAY_WITHDRAWAL_NETWORK_RULES,
        ({ input }) =>
          wrap(async () => {
            if (!portalSql)
              throw new WithdrawalNetworkRuleError('withdrawal_network_rules.unwired', 'withdrawal rules need the pay database');
            return readWithdrawalNetworkRules(portalSql, input.assetId, input.networkId);
          }),
        payRefusal,
      ),

      estimateFee: scopedProcedure('trade:read')
        .input(z.object({ assetId: assetIdSchema, chain: z.string().min(1), address: z.string().min(1) }))
        .output(z.object({ fee: amountSchema, assetId: assetIdSchema, address: z.string(), sent: z.literal(false) }))
        .query(({ input }) => wrap(async () => userMoney.estimateWithdrawalFee(input))),
    }),
  });
}

export type PayRouter = ReturnType<typeof createPayRouter>;

function toPaymentOut(view: Awaited<ReturnType<PayService['getPayment']>>): Omit<PaymentViewOut, 'failure' | 'pricingSnapshot'> {
  return {
    id: view.id,
    merchantId: view.merchantId,
    profileId: view.profileId,
    amount: formatAmount(view.amount),
    assetId: view.assetId,
    method: view.method,
    railAdapter: view.railAdapter,
    railRef: view.railRef,
    status: view.status,
    capturedAmount: formatAmount(view.capturedAmount),
    refundedAmount: formatAmount(view.refundedAmount),
    createdAt: view.createdAt.toISOString(),
    customerRef: view.customerRef,
  };
}

function toDepositOut(row: Awaited<ReturnType<UserMoneyService['credit']>>) {
  return {
    id: row.id,
    userId: row.userId,
    assetId: row.assetId,
    amount: formatAmount(row.amount),
    rail: row.rail,
    railRef: row.railRef,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * `creditedBy` is absent from the wire shape on purpose: which operator credited
 * a balance is an internal audit fact, and naming them to the beneficiary serves
 * nobody. Same reasoning as `reviewedBy` on a KYC record.
 */
function toWithdrawalOut(row: WithdrawalRecord): WithdrawalViewOut {
  return {
    id: row.id,
    userId: row.userId,
    assetId: asAssetId(row.assetId),
    amount: formatAmount(row.amount),
    rail: row.rail,
    destination: row.destination,
    clientRef: row.clientRef,
    railRef: row.railRef,
    attempts: row.attempts,
    failureCode: row.failureCode,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    customerStatus: shownStatus(row.status, row.failureCode, row.journal),
    cancellable: isCancellable(row.status, row.failureCode, row.journal, row.dispatchJournaled),
    networkId: row.networkId ?? null,
    fee: row.fee == null ? null : formatAmount(row.fee),
  };
}

function toSettlementDetail(
  row: Awaited<ReturnType<PayService['getSettlement']>> & {
    createdAt?: Date;
    sentAt?: Date | null;
    settledAt?: Date | null;
    failedAt?: Date | null;
    failure?: SettlementDetailOut['failure'];
    pricingSnapshot?: SettlementDetailOut['pricingSnapshot'];
  },
): SettlementDetailOut {
  const at = (value: Date | string | null | undefined): string | null => {
    if (value == null) return null;
    return value instanceof Date ? value.toISOString() : value;
  };
  return {
    ...toSettlementOut(row),
    createdAt: at(row.createdAt),
    sentAt: at(row.sentAt),
    settledAt: at(row.settledAt),
    failedAt: at(row.failedAt),
    failure: row.failure ?? null,
    pricingSnapshot: row.pricingSnapshot ?? null,
  };
}

function toSettlementOut(row: Awaited<ReturnType<PayService['getSettlement']>>): SettlementViewOut {
  return {
    id: row.id,
    merchantId: row.merchantId,
    window: row.window,
    assetId: row.assetId,
    gross: formatAmount(row.gross),
    fees: formatAmount(row.fees),
    net: formatAmount(row.net),
    payoutMethod: row.payoutMethod,
    payoutRef: row.payoutRef,
    status: row.status,
    ...(row.clearingPending && row.clearingPending.length > 0 ? { clearingPending: row.clearingPending } : {}),
  };
}

export type WithdrawalDirectGate = (input: {
  userId: string;
  assetId: string;
  amount: Amount;
  clientRef: string;
  destination?: { kind: string; ref: string };
}) => Promise<void>;

export function toTrpcError(err: unknown): unknown {
  if (err instanceof PayGuardRefusal) return guardRefusalToTrpc(err);
  if (err instanceof ControlError) return controlToTrpcError(err);
  if (err instanceof WithdrawalQuoteError) return withdrawalQuoteToTrpcError(err);
  if (err instanceof WithdrawalNetworkRuleError) return withdrawalNetworkRuleToTrpcError(err);
  if (err instanceof WithdrawalApprovalError) return withdrawalApprovalToTrpcError(err);
  if (err instanceof AllowlistError) return allowlistToTrpcError(err);
  if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof AuthError) {
    return new TRPCError({
      code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN',
      message: err.message,
      cause: err,
    });
  }
  if (err instanceof SandboxRailRefusal) {
    return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (err instanceof PublicCheckoutUnavailable) {
    return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (err instanceof DestinationKindError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (err instanceof PayoutDestinationNotFoundError) {
    return new TRPCError({ code: 'NOT_FOUND', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (
    err instanceof PayoutDestinationInFlightError ||
    err instanceof PayoutDestinationConflictError ||
    err instanceof PayoutDestinationNotHeldError
  ) {
    return new TRPCError({ code: 'CONFLICT', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (
    err instanceof PayoutDestinationMissingError ||
    err instanceof PayoutDestinationUnverifiedError ||
    err instanceof PayoutDestinationHeldError
  ) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: `${err.code}: ${err.message}`, cause: err });
  }
  if (!(err instanceof PayError)) return err;

  const code = (() => {
    switch (err.code) {
      case 'pay.merchant_not_found':
      case 'pay.payout_destination_not_found':
      case 'pay.payment_not_found':
      case 'pay.profile_not_found':
      case 'pay.dispute_not_found':
      case 'pay.link_not_found':
      case 'pay.link_inactive':
      case 'pay.settlement_not_found':
      case 'pay.refund_not_found':
      case 'pay.checkout_session_not_found':
      case 'pay.price_not_found':
        return 'NOT_FOUND' as const;
      case 'pay.link_expired':
      case 'pay.checkout_session_expired':
        return 'BAD_REQUEST' as const;
      case 'pay.link_exhausted':
      case 'pay.link_payment_waiting':
      case 'pay.payment_not_in_our_custody':
      case 'pay.checkout_session_closed':
      case 'pay.merchant_parent_present':
        return 'CONFLICT' as const;
      case 'pay.checkout_busy':
      case 'pay.statement_busy':
        return 'TOO_MANY_REQUESTS' as const;
      case 'pay.routing_input_missing':
      case 'pay.checkout_method_required':
      case 'pay.checkout_method_not_offered':
        return 'BAD_REQUEST' as const;
      case 'pay.checkout_no_method':
        return 'SERVICE_UNAVAILABLE' as const;
      case 'pay.routing_no_rail':
      case 'pay.routing_approval_rate_unset':
      case 'pay.rail_outcome_unknown':
      case 'pay.ledger_outcome_unknown':
      case 'pay.settlement_book_unrecognised':
      case 'pay.identity_admission_unavailable':
      case 'pay.payout_destination_missing':
      case 'pay.payout_destination_unverified':
      case 'pay.payout_destination_held':
      case 'pay.destination_hold_unset':
      case 'pay.payout_admission_missing':
      case 'pay.fee_bps_unset':
      case 'pay.partner_fee_rate_unset':
      case 'pay.receiving_wallet_unset':
      case 'pay.starter_fee_unpublished':
      case 'pay.link_ttl_unset':
      case 'pay.purchase_hold_period_unset':
      case 'pay.link_max_ttl_unset':
      case 'pay.checkout_session_ttl_unset':
      case 'pay.checkout_max_open_sessions_unset':
      case 'pay.payment_list_limit_unset':
      case 'pay.payment_history_limit_unset':
      case 'pay.payment_link_list_limit_unset':
      case 'pay.settlement_list_limit_unset':
      case 'pay.destination_list_limit_unset':
      case 'pay.refund_list_limit_unset':
      case 'pay.statement_list_limit_unset':
      case 'pay.statement_range_required':
      case 'pay.statement_range_too_wide':
      case 'pay.statement_too_large':
      case 'pay.withdrawal_list_limit_unset':
      case 'pay.webhook_delivery_list_limit_unset':
      case 'pay.webhook_endpoint_list_limit_unset':
      case 'pay.subscription_mandate_list_limit_unset':
      case 'pay.subscription_list_limit_unset':
      case 'pay.subscription_execution_list_limit_unset':
      case 'pay.subscription_cycle_list_limit_unset':
      case 'pay.due_subscriptions_batch_limit_unset':
      case 'pay.due_webhook_deliveries_batch_limit_unset':
      case 'pay.capture_reconcile_disabled':
      case 'pay.capture_reconcile_batch_limit_unset':
      case 'pay.kyb_profile_unbound':
      case 'pay.chargeback_shortfall_unfunded':
      case 'pay.chargeback_ledger_failed':
      case 'pay.chargeback_outcome_busy':
      case 'pay.price_archived':
      case 'pay.product_archived':
      case 'pay.payout_clearing_pending':
      case 'pay.withdrawal_tag_unsupported':
        return 'PRECONDITION_FAILED' as const;
      case 'pay.invalid_transition':
      case 'pay.payout_recovery_conflict':
      case 'pay.identity_admission_conflict':
      case 'pay.nothing_captured':
      case 'pay.capture_exceeds_authorized':
      case 'pay.refund_exceeds_captured':
      case 'pay.refund_in_flight':
      case 'pay.refund_id_spent':
      case 'pay.refund_id_conflict':
      case 'pay.chargeback_plan_conflict':
      case 'pay.settlement_in_flight':
      case 'pay.payout_destination_in_flight':
      case 'pay.payout_destination_verified_locked':
      case 'pay.destination_change_pending':
      case 'pay.destination_verify_mismatch':
      case 'pay.payout_destination_not_held':
      case 'pay.payout_destination_conflict':
      case 'pay.settlement_desynced':
      case 'pay.settlement_ledger_conflict':
      case 'pay.settlement_not_pending':
      case 'pay.settlement_released':
      case 'pay.withdrawal_amount_held':
        return 'CONFLICT' as const;
      case 'pay.withdrawal_history_unwired':
      case 'pay.withdrawal_eligibility_unwired':
      case 'pay.internal_settlement_unwired':
      case 'pay.withdrawal_destination_cooling':
      case 'pay.withdrawal_destination_cooling_unset':
      case 'pay.withdrawal_destination_unapproved':
      case 'pay.withdrawal_destination_unavailable':
      case 'pay.withdrawal_fee_unbound':
        return 'PRECONDITION_FAILED' as const;
      case 'pay.withdrawal_destination_locked':
        return 'FORBIDDEN' as const;
      case 'pay.withdrawal_not_found':
      case 'pay.wallet_not_found':
        return 'NOT_FOUND' as const;
      case 'pay.deposit_conflict':
      case 'pay.withdrawal_conflict':
      case 'pay.withdrawal_not_cancellable':
      case 'pay.withdrawal_not_reversible':
      case 'pay.withdrawal_canceled':
      case 'pay.idempotency_conflict':
        return 'CONFLICT' as const;
      case 'pay.webhook_invalid':
        return 'UNAUTHORIZED' as const;
      case 'pay.merchant_inactive':
      case 'pay.identity_admission_denied':
      case 'pay.merchant_forbidden':
      case 'pay.destination_step_up_required':
      case 'pay.destination_api_key_refused':
      case 'pay.sandbox_key_refused':
      case 'pay.sandbox_looks_live':
      case 'pay.destination_session_required':
      case 'pay.destination_role_forbidden':
      case 'pay.submerchant_permission_denied':
      case 'pay.rail_not_creditable':
      case 'pay.kyb_operator_required':
      case 'pay.kyb_required':
      case 'pay.wallet_forbidden':
      case 'pay.category_prohibited':
      case 'pay.reserve_terms_unset':
      case 'pay.category_rail_refused':
      case 'pay.category_not_chosen':
        return 'FORBIDDEN' as const;
      case 'pay.kyb_invalid':
      case 'pay.kyb_identity_changed':
        return 'CONFLICT' as const;
      default:
        return 'BAD_REQUEST' as const;
    }
  })();

  return new TRPCError({ code, message: `${err.code}: ${err.message}`, cause: err });
}
