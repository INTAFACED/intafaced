import {
  conversionResolveProposeInputSchema,
  conversionResolveProposeResultSchema,
  conversionResolveConfirmInputSchema,
  conversionResolveConfirmResultSchema,
  conversionLateFillProposeInputSchema,
  conversionLateFillProposeResultSchema,
  conversionLateFillConfirmResultSchema,
  conversionLateFillBookProposeInputSchema,
  conversionLateFillBookProposeResultSchema,
  conversionLateFillBookConfirmResultSchema,
  conversionLateFillSweepResultSchema,
  conversionHoldSweepResultSchema,
} from '@intafaced/contracts/conversion';
import { TRPCError, router } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { FounderAuthority } from '../founder-authority.js';
import type { Sql } from 'postgres';
import { metricsToTrpcError, type MetricsRuntime } from '../metrics/index.js';
import { createFounderOpsRouter, type FounderOpsRouter } from '../merchant-ops/router.js';
import { notBuilt } from './errors.js';
import { treasuryExposureView, type ConversionInventorySource } from '../treasury/exposure.js';
import type { TreasuryLimits } from '../treasury/config.js';
import type { ControlService } from '../control/service.js';
import type { ConversionService } from '../conversion/service.js';
import { mapConversionError } from '../conversion/errors.js';
import type { PayHaltStore } from '../halts/store.js';
import { createFounderControlRouter, founderApprovalProcedures, founderChangeProcedures } from './founder-control.js';
import { founderProcedure, type FounderContext } from './founder-procedure.js';
import { readMerchantDrilldown } from './merchant-drilldown.js';
import { guarded } from './control-errors.js';
import { createDepositSettingsRouter, type DepositSettingsMountDeps } from '../custody/deposits/settings.js';
import { createDepositFreezesRouter, type DepositFreezesMountDeps } from '../custody/deposits/freezes.js';
import { createDepositTravelRuleRouter, type DepositTravelRuleMountDeps } from '../custody/deposits/travel-rule.js';
import { createDepositOpenItemsRouter, type DepositOpenItemsMountDeps } from '../custody/deposits/open-items.js';
import { createRegistriesRouter, type RegistriesMountDeps } from '../registries/index.js';
import { createCategoryPolicyRouter, type CategoryPolicyMountDeps } from '../onboarding-policy/category-router.js';
import { createProviderTermsRouter, type ProviderTermsMountDeps } from '../provider-terms/router.js';
import { createCustodyRouter, type CustodyMountDeps } from '../custody/router.js';
import { createPurchaseHoldRouter, type PurchaseHoldMountDeps } from '../withdrawals/purchase-holds/router.js';
import { createWithdrawalQuoteRouter, type WithdrawalQuoteMountDeps } from '../withdrawals/quotes/router.js';
import { createWithdrawalNetworkRulesRouter, type WithdrawalNetworkRulesMountDeps } from '../withdrawals/network-rules/service.js';
import { createTravelRuleRouter, type TravelRuleMountDeps } from '../travel-rule/router.js';
import { createWithdrawalReturnRouter, type WithdrawalReturnMountDeps } from '../withdrawals/returns/router.js';
import { createAllowlistFounderRouter, type AllowlistMountDeps } from '../withdrawals/allowlist/router.js';
import { createWithdrawalApprovalFounderRouter, type WithdrawalApprovalMountDeps } from '../withdrawals/approvals/router.js';
import { createWithdrawalLimitsRouter, type WithdrawalLimitsMountDeps } from '../limits/change-router.js';
import { createFounderMerchantReads } from './founder-merchant-reads.js';
import { MerchantOpsError } from '../merchant-ops/errors.js';
import { PayError } from '../payment-service.js';
import type { PayService } from '../payment-service.js';
import type { MerchantStarterFee } from '../starter-fee.js';
import type { DisputeCaseStore } from '../fraud/dispute-case.js';
import {
  PAY_FOUNDER_ADMIN_MERCHANTS_SECTION,
  PAY_FOUNDER_ADMIN_MERCHANTS_RECENT,
  PAY_FOUNDER_ADMIN_PAYOUTS_LIST,
  PAY_FOUNDER_ADMIN_DISPUTES_LIST,
  PAY_FOUNDER_ADMIN_LIVE_SUMMARY,
  PAY_FOUNDER_ADMIN_RISK_SUMMARY,
  PAY_FOUNDER_ADMIN_METRICS_MERCHANT,
  PAY_FOUNDER_ADMIN_METRICS_GLOBAL,
  PAY_FOUNDER_ADMIN_MERCHANTS_LIST,
  PAY_FOUNDER_ADMIN_METRICS_MERCHANT_SERIES,
  PAY_FOUNDER_ADMIN_MERCHANTS_DRILLDOWN,
  PAY_FOUNDER_ADMIN_TREASURY_EXPOSURE,
} from '@intafaced/contracts/pay-founder-admin-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

export interface FounderTreasuryDeps {
  readonly sql: Sql;
  readonly limits: TreasuryLimits;
  readonly inventory: ConversionInventorySource;
}

export interface FounderAdminMounts {
  metrics?: MetricsRuntime;
  registries?: RegistriesMountDeps;
  categoryPolicy?: CategoryPolicyMountDeps;
  providerTerms?: ProviderTermsMountDeps;
  depositSettings?: DepositSettingsMountDeps;
  depositFreezes?: DepositFreezesMountDeps;
  depositTravelRule?: DepositTravelRuleMountDeps;
  depositOpenItems?: DepositOpenItemsMountDeps;
  limits?: WithdrawalLimitsMountDeps;
  custody?: CustodyMountDeps;
  purchaseHolds?: PurchaseHoldMountDeps;
  withdrawalQuotes?: WithdrawalQuoteMountDeps;
  withdrawalNetworkRules?: WithdrawalNetworkRulesMountDeps;
  travelRule?: TravelRuleMountDeps;
  withdrawalReturns?: WithdrawalReturnMountDeps;
  withdrawalApprovals?: WithdrawalApprovalMountDeps;
  allowlist?: AllowlistMountDeps;
  ops?: FounderOpsRouter;
  treasury?: FounderTreasuryDeps;
  control?: ControlService;
  halts?: PayHaltStore;
  conversion?: ConversionService;
  sql?: Sql;
  pay?: PayService;
  disputes?: DisputeCaseStore;
  starterFee?: MerchantStarterFee | null;
}

const PAY_SECTIONS = new Set(['payments', 'refunds', 'settlements', 'links', 'destinations']);

async function readWrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MerchantOpsError) {
      const code =
        err.kind === 'not_found'
          ? 'NOT_FOUND'
          : err.kind === 'forbidden'
            ? 'FORBIDDEN'
            : err.kind === 'conflict'
              ? 'CONFLICT'
              : err.kind === 'precondition'
                ? 'PRECONDITION_FAILED'
                : err.kind === 'unavailable'
                  ? 'SERVICE_UNAVAILABLE'
                  : 'BAD_REQUEST';
      throw new TRPCError({ code, message: err.code, cause: err });
    }
    if (err instanceof PayError) {
      throw new TRPCError({
        code: err.code === 'pay.merchant_not_found' ? 'NOT_FOUND' : 'BAD_REQUEST',
        message: err.code,
        cause: err,
      });
    }
    throw metricsToTrpcError(err);
  }
}

const inlineSchema1 = z.object({}).strict();
const inlineSchema2 = z.object({}).strict();

export function createFounderAdminRouter(founderAuthority: FounderAuthority, mounts: FounderAdminMounts = {}) {
  const {
    metrics,
    registries,
    categoryPolicy,
    depositSettings,
    depositFreezes,
    depositTravelRule,
    depositOpenItems,
    limits,
    custody,
    purchaseHolds,
    travelRule,
    withdrawalQuotes,
    withdrawalNetworkRules,
    withdrawalReturns,
    withdrawalApprovals,
    allowlist,
    treasury,
    control,
    halts,
    conversion,
  } = mounts;
  const reads = mounts.sql
    ? createFounderMerchantReads({ sql: mounts.sql, pay: mounts.pay, disputes: mounts.disputes, starterFee: mounts.starterFee })
    : null;
  const ops = mounts.ops ?? createFounderOpsRouter({ founderAuthority });
  const providerTerms = mounts.providerTerms ?? (mounts.sql ? { sql: mounts.sql } : undefined);
  const founder = founderProcedure(founderAuthority);
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw metricsToTrpcError(err);
    }
  };
  return router({
    founderAdmin: router({
      ...(registries ? { registries: createRegistriesRouter({ founderAuthority, ...registries }) } : {}),
      ...(categoryPolicy ? { categoryPolicy: createCategoryPolicyRouter({ founderAuthority, ...categoryPolicy }) } : {}),
      ...(providerTerms ? { providerTerms: createProviderTermsRouter({ founderAuthority, ...providerTerms }) } : {}),
      ...(depositSettings ? { depositSettings: createDepositSettingsRouter({ founderAuthority, ...depositSettings }) } : {}),
      ...(depositFreezes ? { depositFreezes: createDepositFreezesRouter({ founderAuthority, ...depositFreezes }) } : {}),
      ...(depositTravelRule ? { depositTravelRule: createDepositTravelRuleRouter({ founderAuthority, ...depositTravelRule }) } : {}),
      ...(depositOpenItems ? { depositOpenItems: createDepositOpenItemsRouter({ founderAuthority, ...depositOpenItems }) } : {}),
      ...(limits ? { limits: createWithdrawalLimitsRouter({ founderAuthority, ...limits }) } : {}),
      ...(custody ? { custody: createCustodyRouter({ founderAuthority, ...custody }) } : {}),
      ...(purchaseHolds ? { purchaseHolds: createPurchaseHoldRouter({ founderAuthority, ...purchaseHolds }) } : {}),
      ...(withdrawalQuotes ? { withdrawalQuotes: createWithdrawalQuoteRouter({ founderAuthority, ...withdrawalQuotes }) } : {}),
      ...(withdrawalNetworkRules
        ? { withdrawalNetworkRules: createWithdrawalNetworkRulesRouter({ founderAuthority, ...withdrawalNetworkRules }) }
        : {}),
      ...(travelRule ? { travelRule: createTravelRuleRouter({ founderAuthority, ...travelRule }) } : {}),
      ...(withdrawalReturns ? { withdrawalReturns: createWithdrawalReturnRouter({ founderAuthority, ...withdrawalReturns }) } : {}),
      ...(withdrawalApprovals
        ? { withdrawalApprovals: createWithdrawalApprovalFounderRouter({ founderAuthority, ...withdrawalApprovals }) }
        : {}),
      ...(allowlist ? { allowlist: createAllowlistFounderRouter({ founderAuthority, ...allowlist }) } : {}),
      // External: tRPC rejects a second `founderAdmin` router, so this one cannot be merged beside it.
      ops,
      merchants: router({
        list: mountRecord(
          PAY_FOUNDER_ADMIN_MERCHANTS_LIST,
          ({ input }) => (metrics ? wrap(() => metrics.reader.merchantList(input)) : notBuilt('founderAdmin.merchants.list')),
          { refusalOf: payRefusal, founder },
        ),
        drilldown: mountRecord(
          PAY_FOUNDER_ADMIN_MERCHANTS_DRILLDOWN,
          ({ input }) => {
            if (!metrics || !control || !halts) return notBuilt('founderAdmin.merchants.drilldown');
            return wrap(() =>
              guarded(() =>
                readMerchantDrilldown({
                  metrics,
                  control,
                  halts,
                  merchantId: input.merchantId,
                  window: input.window,
                }),
              ),
            );
          },
          { refusalOf: payRefusal, founder },
        ),
        section: mountRecord(
          PAY_FOUNDER_ADMIN_MERCHANTS_SECTION,
          ({ ctx, input }) => {
            if (!reads) return notBuilt('founderAdmin.merchants.section');
            if (PAY_SECTIONS.has(input.section) && !reads.hasPay) return notBuilt('founderAdmin.merchants.section');
            return readWrap(() => reads.section((ctx as FounderContext).founderUserId, input));
          },
          { refusalOf: payRefusal, founder },
        ),
        recent: mountRecord(
          PAY_FOUNDER_ADMIN_MERCHANTS_RECENT,
          ({ input }) => (reads ? readWrap(() => reads.recent(input)) : notBuilt('founderAdmin.merchants.recent')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      payouts: router({
        list: mountRecord(
          PAY_FOUNDER_ADMIN_PAYOUTS_LIST,
          ({ input }) => (reads ? readWrap(() => reads.payoutList(input)) : notBuilt('founderAdmin.payouts.list')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      disputes: router({
        list: mountRecord(
          PAY_FOUNDER_ADMIN_DISPUTES_LIST,
          ({ input }) => (reads ? readWrap(() => reads.disputeList(input)) : notBuilt('founderAdmin.disputes.list')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      live: router({
        summary: mountRecord(
          PAY_FOUNDER_ADMIN_LIVE_SUMMARY,
          () => (reads ? readWrap(() => reads.live()) : notBuilt('founderAdmin.live.summary')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      risk: router({
        summary: mountRecord(
          PAY_FOUNDER_ADMIN_RISK_SUMMARY,
          ({ input }) => (reads ? readWrap(() => reads.risk(input)) : notBuilt('founderAdmin.risk.summary')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      metrics: router({
        global: mountRecord(
          PAY_FOUNDER_ADMIN_METRICS_GLOBAL,
          ({ input }) => (metrics ? wrap(() => metrics.reader.globalMetrics(input.window)) : notBuilt('founderAdmin.metrics.global')),
          { refusalOf: payRefusal, founder },
        ),
        merchant: mountRecord(
          PAY_FOUNDER_ADMIN_METRICS_MERCHANT,
          ({ input }) =>
            metrics
              ? wrap(() => metrics.reader.merchantSnapshot(input.merchantId, input.window))
              : notBuilt('founderAdmin.metrics.merchant'),
          { refusalOf: payRefusal, founder },
        ),
        merchantSeries: mountRecord(
          PAY_FOUNDER_ADMIN_METRICS_MERCHANT_SERIES,
          ({ input }) => (metrics ? wrap(() => metrics.reader.merchantSeries(input)) : notBuilt('founderAdmin.metrics.merchantSeries')),
          { refusalOf: payRefusal, founder },
        ),
      }),
      changes: router(founderChangeProcedures(founder, control)),
      approvals: router(founderApprovalProcedures(founder, control)),
      ...(control ? { control: createFounderControlRouter(founder, control) } : {}),
      conversion: router({
        resolve: router({
          propose: founder
            .input(conversionResolveProposeInputSchema)
            .output(conversionResolveProposeResultSchema)
            .mutation(async ({ ctx, input }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.resolve.propose');
              try {
                return await conversion.proposeResolve((ctx as FounderContext).founderUserId, input);
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
          confirm: founder
            .input(conversionResolveConfirmInputSchema)
            .output(conversionResolveConfirmResultSchema)
            .mutation(async ({ ctx, input }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.resolve.confirm');
              try {
                return await conversion.confirmResolve((ctx as FounderContext).founderUserId, input);
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
        }),
        holds: router({
          sweep: founder
            .input(inlineSchema1)
            .output(conversionHoldSweepResultSchema)
            .mutation(async ({ ctx }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.holds.sweep');
              try {
                return await conversion.sweepOrphanHolds((ctx as FounderContext).founderUserId);
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
        }),
        lateFill: router({
          propose: founder
            .input(conversionLateFillProposeInputSchema)
            .output(conversionLateFillProposeResultSchema)
            .mutation(async ({ ctx, input }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.lateFill.propose');
              try {
                return await conversion.proposeLateFillAck((ctx as FounderContext).founderUserId, input);
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
          confirm: founder
            .input(conversionResolveConfirmInputSchema)
            .output(conversionLateFillConfirmResultSchema)
            .mutation(async ({ ctx, input }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.lateFill.confirm');
              try {
                return await conversion.confirmLateFillAck((ctx as FounderContext).founderUserId, input);
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
          sweep: founder
            .input(inlineSchema2)
            .output(conversionLateFillSweepResultSchema)
            .mutation(async ({ ctx }) => {
              if (!conversion) return notBuilt('founderAdmin.conversion.lateFill.sweep');
              try {
                return await conversion.sweepLateFills((ctx as FounderContext).founderUserId, { force: true });
              } catch (error) {
                throw mapConversionError(error);
              }
            }),
          book: router({
            propose: founder
              .input(conversionLateFillBookProposeInputSchema)
              .output(conversionLateFillBookProposeResultSchema)
              .mutation(async ({ ctx, input }) => {
                if (!conversion) return notBuilt('founderAdmin.conversion.lateFill.book.propose');
                try {
                  return await conversion.proposeLateFillBook((ctx as FounderContext).founderUserId, input);
                } catch (error) {
                  throw mapConversionError(error);
                }
              }),
            confirm: founder
              .input(conversionResolveConfirmInputSchema)
              .output(conversionLateFillBookConfirmResultSchema)
              .mutation(async ({ ctx, input }) => {
                if (!conversion) return notBuilt('founderAdmin.conversion.lateFill.book.confirm');
                try {
                  return await conversion.confirmLateFillBook((ctx as FounderContext).founderUserId, input);
                } catch (error) {
                  throw mapConversionError(error);
                }
              }),
          }),
        }),
      }),
      treasury: router({
        exposure: mountRecord(
          PAY_FOUNDER_ADMIN_TREASURY_EXPOSURE,
          async () => {
            if (!treasury) return notBuilt('founderAdmin.treasury.exposure');
            const perAsset = await treasuryExposureView(treasury.sql, treasury.limits, treasury.inventory);
            return { freshness: { asOf: new Date().toISOString(), lagSeconds: 0 }, perAsset };
          },
          { refusalOf: payRefusal, founder },
        ),
      }),
    }),
  });
}
