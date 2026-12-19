import type { MerchantPartnerTerms } from '@intafaced/contracts';
import { mergeRouters } from '@intafaced/contracts/trpc';
import type { LedgerClient } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import type { ConversionService } from '../conversion/service.js';
import type { ReceiptAssetPlaces } from '../merchant-ops/receipt-branding.js';
import type { TeamEmailInviteLimit } from '../merchant-ops/team-email.js';
import type { WebhookRetryLimit, WebhookSettings } from '../merchant-ops/webhooks.js';
import type { WebhookResolver } from '../webhook-url-guard.js';
import type { ControlService } from '../control/service.js';
import type { FounderAuthority } from '../founder-authority.js';
import type { MetricsRuntime } from '../metrics/index.js';
import type { RegistriesMountDeps } from '../registries/index.js';
import type { CategoryPolicyMountDeps } from '../onboarding-policy/category-router.js';
import { createMerchantCatalogRouter, type CatalogMountDeps } from '../catalog/router.js';
import { createCheckoutBrandingRouter, type CheckoutBrandingMountDeps } from '../checkout-branding/router.js';
import { createCheckoutMethodsRouter, type CheckoutMethodsMountDeps } from '../checkout-methods/router.js';
import { createReceivingWalletRouter, type ReceivingWalletMountDeps } from '../receiving-wallet/router.js';
import type { DepositSettingsMountDeps } from '../custody/deposits/settings.js';
import type { DepositFreezesMountDeps } from '../custody/deposits/freezes.js';
import type { DepositTravelRuleMountDeps } from '../custody/deposits/travel-rule.js';
import type { DepositOpenItemsMountDeps } from '../custody/deposits/open-items.js';
import type { CustodyMountDeps } from '../custody/router.js';
import type { PurchaseHoldMountDeps } from '../withdrawals/purchase-holds/router.js';
import type { WithdrawalQuoteMountDeps } from '../withdrawals/quotes/router.js';
import type { WithdrawalNetworkRulesMountDeps } from '../withdrawals/network-rules/service.js';
import type { TravelRuleMountDeps } from '../travel-rule/router.js';
import type { WithdrawalReturnMountDeps } from '../withdrawals/returns/router.js';
import type { WithdrawalApprovalMountDeps } from '../withdrawals/approvals/router.js';
import type { AllowlistMountDeps } from '../withdrawals/allowlist/router.js';
import type { WithdrawalLimitsMountDeps } from '../limits/change-router.js';
import type { DisputeEvidenceGate } from '../merchant-ops/dispute-evidence-policy.js';
import type { DisputeCaseStore } from '../fraud/dispute-case.js';
import type { InvoiceLinkPort } from '../merchant-ops/invoices.js';
import type { PayService } from '../payment-service.js';
import type { MerchantStarterFee } from '../starter-fee.js';
import { createFounderOpsRouter, createMerchantOpsRouter } from '../merchant-ops/index.js';
import { createConversionRouter } from './conversion.js';
import { createFounderAdminRouter, type FounderTreasuryDeps } from './founder-admin.js';
import { createMerchantControlRouter } from './merchant-control.js';
import { createMerchantMetricsRouter } from './merchant-metrics.js';
import { createPayHaltsRouter, type PayHaltsDeps } from './pay-halts.js';
import { createB2bRampRouter } from '../b2b-ramp/router.js';
import { createCustomerEmailNamespaceRouter } from '../customer-emails/router.js';

export { findUnguardedFounderProcedures, founderProcedure } from './founder-procedure.js';

export const FOUNDER_ONLY_PREFIXES = [
  'founderAdmin.',
  'payHalts.set',
  'payHalts.history',
  'payHalts.operatorStatus',
  'payHalts.pendingClears',
  'b2bRamp.founderStatus',
] as const;

export function createPayNamespaces(deps: {
  founderAuthority: FounderAuthority;
  metrics?: MetricsRuntime;
  partnerTerms?: (merchantId: string) => MerchantPartnerTerms;
  registries?: RegistriesMountDeps;
  categoryPolicy?: CategoryPolicyMountDeps;
  catalog?: CatalogMountDeps;
  checkoutBranding?: CheckoutBrandingMountDeps;
  checkoutMethods?: CheckoutMethodsMountDeps;
  receivingWallet?: ReceivingWalletMountDeps;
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
  sql?: Sql;
  ledger?: Pick<LedgerClient, 'balances'>;
  disputeFundsLedger?: Pick<LedgerClient, 'getTxByKey'>;
  webhooksAllowLocalHttp?: boolean;
  webhookRetry?: WebhookRetryLimit;
  webhookSettings?: WebhookSettings;
  webhookResolver?: WebhookResolver | undefined;
  webhookSecretKey?: Buffer | null;
  teamEmailInvite?: TeamEmailInviteLimit;
  payHalts?: PayHaltsDeps;
  treasury?: FounderTreasuryDeps;
  control?: ControlService;
  conversion?: ConversionService;
  evidence?: DisputeEvidenceGate;
  invoiceLinks?: InvoiceLinkPort;
  disputes?: DisputeCaseStore;
  pay?: PayService;
  starterFee?: MerchantStarterFee | null;
  receiptPlaces?: ReceiptAssetPlaces;
}) {
  const opsDeps = {
    founderAuthority: deps.founderAuthority,
    sql: deps.sql,
    ledger: deps.ledger,
    disputeFundsLedger: deps.disputeFundsLedger,
    webhooksAllowLocalHttp: deps.webhooksAllowLocalHttp,
    webhookRetry: deps.webhookRetry,
    webhookSettings: deps.webhookSettings,
    webhookResolver: deps.webhookResolver,
    webhookSecretKey: deps.webhookSecretKey,
    teamEmailInvite: deps.teamEmailInvite,
    evidence: deps.evidence,
    invoiceLinks: deps.invoiceLinks,
    disputes: deps.disputes,
    receiptPlaces: deps.receiptPlaces,
  };
  return mergeRouters(
    createMerchantControlRouter(deps.control),
    createMerchantMetricsRouter(deps.metrics, deps.partnerTerms),
    createFounderAdminRouter(deps.founderAuthority, {
      metrics: deps.metrics,
      registries: deps.registries,
      categoryPolicy: deps.categoryPolicy,
      depositSettings: deps.depositSettings,
      depositFreezes: deps.depositFreezes,
      depositTravelRule: deps.depositTravelRule,
      depositOpenItems: deps.depositOpenItems,
      limits: deps.limits,
      custody: deps.custody,
      purchaseHolds: deps.purchaseHolds,
      withdrawalQuotes: deps.withdrawalQuotes,
      withdrawalNetworkRules: deps.withdrawalNetworkRules,
      travelRule: deps.travelRule,
      withdrawalReturns: deps.withdrawalReturns,
      withdrawalApprovals: deps.withdrawalApprovals,
      allowlist: deps.allowlist,
      ops: createFounderOpsRouter(opsDeps),
      treasury: deps.treasury,
      control: deps.control,
      halts: deps.payHalts?.store,
      conversion: deps.conversion,
      sql: deps.sql,
      pay: deps.pay,
      disputes: deps.disputes,
      starterFee: deps.starterFee,
    }),
    createConversionRouter(deps.conversion),
    createPayHaltsRouter(deps.founderAuthority, deps.payHalts),
    createMerchantOpsRouter(opsDeps),
    createMerchantCatalogRouter(deps.catalog),
    createCheckoutBrandingRouter(deps.checkoutBranding),
    createCheckoutMethodsRouter(deps.checkoutMethods),
    createReceivingWalletRouter(deps.receivingWallet),
    createB2bRampRouter({ founderAuthority: deps.founderAuthority, sql: deps.sql }),
    createCustomerEmailNamespaceRouter({ sql: deps.sql }),
  );
}
export type PayNamespacesRouter = ReturnType<typeof createPayNamespaces>;
