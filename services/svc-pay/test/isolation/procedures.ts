import { randomUUID } from 'node:crypto';
import { ISOLATION_TIER } from './control-seed.js';
import {
  EVM_DESTINATION,
  PROVIDER_TERMS_ID,
  MERCHANT_KEY_SCOPES,
  REGISTRY_NETWORK_ID,
  REGISTRY_VENUE_ID,
  type Entity,
  type RestCall,
  type World,
} from './fixture.js';

const hash = `sha256:${'a'.repeat(64)}`;
const window = { kind: 'preset', preset: 'today' } as const;
const series = { from: '2026-10-01T00:00:00Z', to: '2026-10-08T00:00:00Z', bucket: 'day' } as const;
function statementWindow(): { from: string; to: string } {
  const to = Date.now() + 24 * 60 * 60 * 1000;
  return { from: new Date(to - 7 * 24 * 60 * 60 * 1000).toISOString(), to: new Date(to).toISOString() };
}
export const ghost = (): string => randomUUID();

export const COMPLIANCE_PROCS = [
  'merchant.decideKyb',
  'kyb.decide',
  'kyb.decisionBinding',
  'merchant.businessProfile.review',
  'kyb.documents.reviewView',
  'kyb.documents.review',
  'kyb.documents.file',
  'kyb.requests.reviewList',
  'kyb.requests.create',
  'kyb.requests.close',
  'kyb.requests.file',
] as const;

export const FOUNDER_EXTRA = [
  'accountControls.change',
  'accountControls.getState',
  'accountControls.history',
  'merchantState.set',
  'merchantState.history',
] as const;

export const FOUNDER_PREFIXES = [
  'founderAdmin.',
  'payHalts.set',
  'payHalts.history',
  'payHalts.operatorStatus',
  'payHalts.pendingClears',
  'b2bRamp.founderStatus',
] as const;

export const FOUNDER_FLAG_OFF: Readonly<Record<string, string>> = {
  'b2bRamp.founderStatus': 'pay.b2b_ramp_off',
};

const NOBODY = ghost();
const control = (over: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  target: { area: 'merchant', merchantId: NOBODY },
  action: 'restrict',
  reason: 'isolation drill',
  expectedVersion: '0',
  ...over,
});

const fresh = (): string => `iso-${randomUUID().slice(0, 8)}`;
const registryReason = 'isolation drill';
const venueChange = () => ({
  venueId: REGISTRY_VENUE_ID,
  displayName: 'Isolation drill venue',
  mode: 'disabled',
  priority: 1,
  enabled: false,
  minOrder: null,
  maxOrder: null,
  supportedPairs: [],
  expectedVersion: null,
  reason: registryReason,
});

const networkChange = () => ({
  networkId: fresh(),
  displayName: 'Isolation drill network',
  assetCodes: ['USDT'],
  confirmationsRequired: null,
  enabled: false,
  feeEstimateSource: null,
  feeEstimateAmount: null,
  expectedVersion: null,
  reason: registryReason,
});

export const FOUNDER_INPUTS: Record<string, (w: World) => unknown> = {
  'payHalts.set': () => ({
    requestId: randomUUID(),
    scope: 'conversion',
    target: { level: 'global' },
    halted: true,
    reason: 'isolation drill',
    expectedVersion: '0',
  }),
  'payHalts.history': () => ({ limit: 10 }),
  'payHalts.pendingClears': () => ({ limit: 10 }),
  'payHalts.operatorStatus': () => undefined,
  'founderAdmin.merchants.list': () => ({ limit: 10 }),
  'founderAdmin.merchants.drilldown': (w) => ({ merchantId: w.e.A.merchantId, window }),
  'founderAdmin.merchants.section': (w) => ({ merchantId: w.e.A.merchantId, section: 'profile', limit: 10 }),
  'founderAdmin.merchants.recent': () => ({ limit: 10 }),
  'founderAdmin.payouts.list': () => ({ limit: 10 }),
  'founderAdmin.disputes.list': () => ({ limit: 10 }),
  'founderAdmin.live.summary': () => ({}),
  'founderAdmin.risk.summary': () => ({ topN: 5 }),
  'founderAdmin.metrics.global': () => ({ window }),
  'founderAdmin.metrics.merchant': (w) => ({ merchantId: w.e.A.merchantId, window }),
  'founderAdmin.metrics.merchantSeries': (w) => ({ merchantId: w.e.A.merchantId, ...series }),
  'founderAdmin.registries.venues.list': () => ({}),
  'founderAdmin.registries.venues.save': () => venueChange(),
  'founderAdmin.registries.networks.list': () => ({}),
  'founderAdmin.registries.networks.save': () => networkChange(),
  'founderAdmin.registries.walletRoutes.list': () => ({}),
  'founderAdmin.registries.walletRoutes.save': () => ({
    assetCode: 'USDT',
    networkId: REGISTRY_NETWORK_ID,
    payoutAllowed: false,
    merchantAllow: [],
    merchantDeny: [],
    maxSinglePayout: null,
    expectedVersion: null,
    reason: registryReason,
  }),
  'founderAdmin.registries.preview': () => ({ registry: 'network', change: networkChange() }),
  'founderAdmin.registries.history': () => ({ registry: 'venue', limit: 10 }),
  'founderAdmin.providerTerms.list': () => ({}),
  'founderAdmin.providerTerms.history': () => ({ providerId: PROVIDER_TERMS_ID, limit: 10 }),
  'founderAdmin.providerTerms.quote': () => ({ providerId: PROVIDER_TERMS_ID, assetCode: 'USD', amount: '100' }),
  'founderAdmin.providerTerms.set': () => ({
    providerId: `test-${randomUUID().slice(0, 8)}`,
    fees: null,
    rounding: null,
    reserve: null,
    expectedVersion: null,
    reason: 'TEST isolation drill',
  }),
  'founderAdmin.changes.submit': (w) => ({
    requestId: randomUUID(),
    merchantId: w.control.changeMerchantId,
    change: { kind: 'set_tier', tierId: ISOLATION_TIER.id, archetypeId: 'psp' },
    reason: 'isolation drill',
    expectedVersion: w.control.changeMerchantVersion,
  }),
  'founderAdmin.changes.confirm': (w) => ({
    requestId: w.control.pendingMerchantChangeId,
    decision: 'confirm',
    reason: 'second founder agrees',
    expectedChangeHash: w.control.pendingMerchantChangeHash,
  }),
  'founderAdmin.approvals.list': () => ({ limit: 10 }),
  'founderAdmin.approvals.destination': (w) => ({ approvalId: w.control.founderApprovalId }),
  'founderAdmin.changes.pending': () => ({ limit: 10 }),
  'founderAdmin.control.audit.list': () => ({ limit: 10 }),
  'founderAdmin.control.tiers.list': () => ({}),
  'founderAdmin.control.pricing.rules': () => ({ layer: 'global' }),
  'founderAdmin.control.merchant.get': (w) => ({ merchantId: w.e.A.merchantId }),
  'founderAdmin.control.merchant.usage': (w) => ({ merchantId: w.e.A.merchantId }),
  'founderAdmin.control.configure.submit': () => ({
    requestId: randomUUID(),
    change: { kind: 'upsert_tier', tier: { ...ISOLATION_TIER, id: `iso-${randomUUID().slice(0, 8)}`, name: 'TEST VALUE drill tier' } },
    reason: 'isolation drill',
    expectedVersion: '0',
  }),
  'founderAdmin.control.configure.confirm': (w) => ({
    requestId: w.control.pendingConfigureId,
    decision: 'confirm',
    reason: 'second founder agrees',
    expectedChangeHash: w.control.pendingConfigureHash,
  }),
  'founderAdmin.control.approvals.decide': (w) => ({
    approvalId: w.control.founderApprovalId,
    decision: 'approve',
    expectedPayloadHash: w.control.founderApprovalHash,
    reason: 'isolation drill',
  }),
  'founderAdmin.control.limitRequests.list': () => ({ limit: 10 }),
  'founderAdmin.control.limitRequests.close': (w) => ({
    requestId: w.control.pendingLimitRequestId,
    reason: 'isolation drill close',
  }),
  'founderAdmin.treasury.exposure': () => ({}),
  'founderAdmin.conversion.resolve.propose': () => ({
    requestId: randomUUID(),
    conversionId: ghost(),
    reason: 'isolation drill',
  }),
  'founderAdmin.conversion.resolve.confirm': () => ({
    requestId: randomUUID(),
    decision: 'reject' as const,
    reason: 'isolation drill',
    expectedChangeHash: hash,
  }),
  'founderAdmin.conversion.holds.sweep': () => ({}),
  'founderAdmin.conversion.lateFill.propose': () => ({
    requestId: randomUUID(),
    auditId: ghost(),
    settlement: 'reviewed outside the book',
    reason: 'isolation drill',
  }),
  'founderAdmin.conversion.lateFill.confirm': () => ({
    requestId: randomUUID(),
    decision: 'reject' as const,
    reason: 'isolation drill',
    expectedChangeHash: hash,
  }),
  'founderAdmin.conversion.lateFill.sweep': () => ({}),
  'founderAdmin.conversion.lateFill.book.propose': () => ({
    requestId: randomUUID(),
    auditId: ghost(),
    reason: 'isolation drill',
  }),
  'founderAdmin.conversion.lateFill.book.confirm': () => ({
    requestId: randomUUID(),
    decision: 'reject' as const,
    reason: 'isolation drill',
    expectedChangeHash: hash,
  }),
  'founderAdmin.ops.notes.add': (w) => ({ merchantId: w.e.A.merchantId, body: 'isolation drill', tags: ['drill'], flagged: false }),
  'founderAdmin.ops.notes.list': (w) => ({ merchantId: w.e.A.merchantId, limit: 10 }),
  'founderAdmin.ops.notes.retract': (w) => ({ noteId: w.operatorNoteId, reason: 'isolation drill' }),
  'founderAdmin.ops.receiptTemplate.save': () => ({
    requestId: '00000000-0000-4000-8000-00000000007a',
    logoRef: 'ops-logo',
    accent: '#112233',
    footer: 'Ops footer',
    language: 'en',
  }),
  'accountControls.change': () => control(),
  'merchantState.set': () => control(),
  'accountControls.getState': () => ({ target: { area: 'merchant', merchantId: NOBODY } }),
  'accountControls.history': () => ({ target: { area: 'merchant', merchantId: NOBODY }, limit: 5 }),
  'merchantState.history': () => ({ target: { area: 'merchant', merchantId: NOBODY }, limit: 5 }),
};

export interface ProbeIds {
  merchantId: string;
  paymentId: string;
  settlementId: string;
  linkId: string;
  endpointId: string;
  spareEndpointId: string;
  deliveryId: string;
  disputeId: string;
  customerRef: string;
  exportJobId: string;
  notificationId: string;
  memberId: string;
  inviteId: string;
  approvalId: string;
  refundEventId: string;
  invoiceId: string;
  evidenceId: string;
}

export const idsOfEntity = (e: Entity): ProbeIds => ({
  merchantId: e.merchantId,
  paymentId: e.paymentId,
  settlementId: e.settlementId,
  linkId: e.linkId,
  endpointId: e.endpointId,
  spareEndpointId: e.spareEndpointId,
  deliveryId: e.deliveryId,
  disputeId: e.disputeId,
  customerRef: e.customerRef,
  exportJobId: e.exportJobId,
  notificationId: e.notificationId,
  memberId: e.memberId,
  inviteId: e.inviteId,
  approvalId: e.approvalId,
  refundEventId: e.refundEventId,
  invoiceId: e.invoiceId,
  evidenceId: e.evidenceId,
});
export const ghostIds = (): ProbeIds => ({
  merchantId: ghost(),
  paymentId: ghost(),
  settlementId: ghost(),
  linkId: ghost(),
  endpointId: ghost(),
  spareEndpointId: ghost(),
  deliveryId: ghost(),
  disputeId: `dp-${ghost()}`,
  customerRef: `cust-${ghost()}`,
  exportJobId: ghost(),
  notificationId: ghost(),
  memberId: ghost(),
  inviteId: ghost(),
  approvalId: ghost(),
  refundEventId: ghost(),
  invoiceId: ghost(),
  evidenceId: ghost(),
});

export interface MerchantProc {
  path: string;
  scope: string;
  input: (ids: ProbeIds) => unknown;
  mixed?: boolean;
  own: 'ok' | 'service';
  sessionOnly?: boolean;
  ownCause?: string;
  stub?: boolean;
}

const paymentBody = (ids: ProbeIds) => ({
  merchantId: ids.merchantId,
  amount: '1',
  assetId: 'USDT',
  method: 'card',
  railAdapter: 'card-sandbox',
  instrument: { kind: 'card', token: 'tok_ok' },
});

export const MERCHANT_PROCS: MerchantProc[] = [
  {
    path: 'merchant.setPayoutDestination',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.destination_step_up_required',
    input: (i) => ({ merchantId: i.merchantId, railId: 'crypto-native', kind: 'crypto', ref: EVM_DESTINATION }),
  },
  {
    path: 'merchant.payoutDestinations.change',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.destination_step_up_required',
    input: (i) => ({ merchantId: i.merchantId, railId: 'crypto-native', kind: 'crypto', ref: EVM_DESTINATION }),
  },
  {
    path: 'merchant.payoutDestinations.add',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    input: (i) => ({ merchantId: i.merchantId, railId: 'crypto-native', kind: 'crypto', ref: EVM_DESTINATION }),
  },
  { path: 'merchant.submitKyb', scope: 'pay:onboard', own: 'service', input: (i) => ({ merchantId: i.merchantId, kybRef: 'dossier-1' }) },
  {
    path: 'merchant.decideKybStub',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ merchantId: i.merchantId, decision: 'approved' }),
  },
  { path: 'merchant.profile', scope: 'pay:write', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchant.checkoutSettings.get', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchant.createLink', scope: 'pay:write', own: 'ok', input: (i) => ({ merchantId: i.merchantId, label: 'probe' }) },
  { path: 'merchant.listLinks', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  {
    path: 'merchant.getLink',
    scope: 'pay:read',
    own: 'ok',
    mixed: true,
    input: (i) => ({ merchantId: i.merchantId, linkId: i.linkId }),
  },
  {
    path: 'merchant.deactivateLink',
    scope: 'pay:write',
    own: 'service',
    mixed: true,
    input: (i) => ({ merchantId: i.merchantId, linkId: i.linkId }),
  },
  { path: 'merchant.balances', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, assetId: 'USDT' }) },
  { path: 'merchant.businessProfile.get', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchant.businessProfile.history', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 20 }) },
  {
    path: 'merchant.businessProfile.submit',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ merchantId: i.merchantId, reason: 'isolation drill', displayName: 'Isolation Name', expectedVersion: '0' }),
  },
  {
    path: 'merchant.businessProfile.setSecondApproval',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ merchantId: i.merchantId, enabled: false }),
  },
  {
    path: 'merchant.businessProfile.confirm',
    scope: 'pay:write',
    own: 'service',
    ownCause: 'pay.profile_change_not_found',
    sessionOnly: true,
    input: (i) => ({
      merchantId: i.merchantId,
      requestId: ghost(),
      decision: 'confirm',
      expectedChangeHash: hash,
      reason: 'isolation drill',
    }),
  },
  { path: 'merchant.onboarding.progress', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  {
    path: 'merchantAnalytics.volume',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, ...series, limit: 20 }),
  },
  {
    path: 'merchantAnalytics.fees',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, ...series, limit: 20 }),
  },
  {
    path: 'merchantAnalytics.declines',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, from: series.from, to: series.to }),
  },
  {
    path: 'merchant.payoutDestinations.list',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, limit: 50 }),
  },
  {
    path: 'merchant.payoutDestinations.setDefault',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.payout_destination_not_found',
    input: (i) => ({ merchantId: i.merchantId, destinationId: ghost() }),
  },
  {
    path: 'merchant.payoutDestinations.cancelHold',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.payout_destination_not_found',
    input: (i) => ({ merchantId: i.merchantId, destinationId: ghost() }),
  },
  {
    path: 'merchant.payoutDestinations.remove',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.payout_destination_not_found',
    input: (i) => ({ merchantId: i.merchantId, destinationId: ghost() }),
  },
  {
    path: 'merchant.statement.list',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, limit: 50, ...statementWindow() }),
  },
  { path: 'payHalts.status', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'payment.create', scope: 'pay:write', own: 'service', input: (i) => paymentBody(i) },
  { path: 'payment.authorize', scope: 'pay:write', own: 'service', input: (i) => ({ paymentId: i.paymentId }) },
  { path: 'payment.capture', scope: 'pay:write', own: 'service', input: (i) => ({ paymentId: i.paymentId }) },
  {
    path: 'payment.refund',
    scope: 'pay:refund',
    own: 'service',
    input: (i) => ({ paymentId: i.paymentId, amount: '1', refundId: `w14-${randomUUID()}` }),
  },
  { path: 'payment.get', scope: 'pay:read', own: 'ok', input: (i) => ({ paymentId: i.paymentId }) },
  { path: 'payment.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'payment.history', scope: 'pay:read', own: 'ok', input: (i) => ({ paymentId: i.paymentId, limit: 50 }) },
  { path: 'payment.refunds.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'payment.refunds.get', scope: 'pay:read', own: 'ok', input: (i) => ({ refundEventId: i.refundEventId }) },
  {
    path: 'settlement.run',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ merchantId: i.merchantId, window: `w14-${randomUUID().slice(0, 8)}`, assetId: 'USDT' }),
  },
  {
    path: 'settlement.payout',
    scope: 'pay:payout',
    own: 'service',
    input: (i) => ({ settlementId: i.settlementId, railId: 'crypto-native' }),
  },
  { path: 'settlement.get', scope: 'pay:read', own: 'ok', input: (i) => ({ settlementId: i.settlementId }) },
  { path: 'settlement.lifecycle', scope: 'pay:read', own: 'ok', input: (i) => ({ settlementId: i.settlementId }) },
  { path: 'settlement.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'settlement.release', scope: 'pay:write', own: 'service', input: (i) => ({ settlementId: i.settlementId, reason: 'probe' }) },
  { path: 'kyb.submit', scope: 'pay:onboard', own: 'service', input: (i) => ({ merchantId: i.merchantId, kybRef: 'dossier-2' }) },
  { path: 'fraud.getDispute', scope: 'pay:read', own: 'ok', input: (i) => ({ disputeId: i.disputeId }) },
  {
    path: 'fraud.enqueueReview',
    scope: 'pay:write',
    own: 'ok',
    input: (i) => ({
      id: `rev-${i.merchantId}`,
      merchantId: i.merchantId,
      amount: '99',
      assetId: 'USDT',
      recentPaymentCount: 50,
      thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
    }),
  },
  { path: 'submerchant.get', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'submerchant.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'submerchantPermission.list', scope: 'pay:read', own: 'ok', input: (i) => ({ subjectMerchantId: i.merchantId, limit: 50 }) },
  { path: 'submerchantPermission.history', scope: 'pay:read', own: 'ok', input: (i) => ({ subjectMerchantId: i.merchantId, limit: 50 }) },
  { path: 'merchantControl.get', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchantControl.usage', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchantControl.reserve', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  {
    path: 'merchantControl.topUp.options',
    scope: 'pay:read',
    own: 'service',
    ownCause: 'pay.topup_unconfigured',
    input: (i) => ({ merchantId: i.merchantId }),
  },
  {
    path: 'merchantControl.pricing.preview',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, assetCode: 'USDT', amount: '10' }),
  },
  { path: 'merchantControl.approvals.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 10 }) },
  { path: 'merchantControl.tiers.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchantControl.pricing.history', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 20 }) },
  { path: 'merchantControl.limits.open', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId }) },
  {
    path: 'merchantControl.limits.requestIncrease',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({
      merchantId: i.merchantId,
      requestId: randomUUID(),
      caps: [{ kind: 'per_payment', assetCode: 'USDT', limit: '10' }],
      reason: 'isolation drill',
    }),
  },
  {
    path: 'merchantControl.limits.withdraw',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.limit_request_not_found',
    input: (i) => ({ merchantId: i.merchantId, requestId: randomUUID(), reason: 'isolation drill' }),
  },
  {
    path: 'merchantControl.approvals.request',
    scope: 'pay:payout',
    own: 'service',
    mixed: true,
    sessionOnly: true,
    input: (i) => ({ merchantId: i.merchantId, settlementId: i.settlementId, railId: 'crypto-native' }),
  },
  {
    path: 'merchantControl.approvals.decide',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    ownCause: 'pay.approval_self_approval',
    input: (i) => ({ approvalId: i.approvalId, decision: 'approve', expectedPayloadHash: hash, reason: 'checked' }),
  },
  {
    path: 'merchantControl.approvals.cancel',
    scope: 'pay:payout',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ approvalId: i.approvalId, reason: 'isolation drill' }),
  },
  { path: 'merchantMetrics.snapshot', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, window }) },
  {
    path: 'merchantMetrics.series',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId, ...series }),
  },
  {
    path: 'merchantMetrics.settlementAssets',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId }),
  },
  {
    path: 'merchantMetrics.partnerTerms',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ merchantId: i.merchantId }),
  },
  {
    path: 'conversion.quote',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ merchantId: i.merchantId, settlementId: i.settlementId, fromAsset: 'USD', toAsset: 'USDT', fromAmount: '10' }),
  },
  { path: 'conversion.execute', scope: 'pay:payout', own: 'service', input: () => ({ requestId: ghost(), quoteId: ghost() }) },
  { path: 'conversion.get', scope: 'pay:read', own: 'service', input: () => ({ conversionId: ghost() }) },
  { path: 'conversion.list', scope: 'pay:read', own: 'ok', input: (i) => ({ merchantId: i.merchantId, limit: 10 }) },
  {
    path: 'merchantOps.disputes.get',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ disputeId: i.disputeId }),
  },
  {
    path: 'merchantOps.disputes.getEvidence',
    scope: 'pay:read',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ evidenceId: i.evidenceId }),
  },
  {
    path: 'merchantOps.disputes.uploadEvidence',
    scope: 'pay:write',
    own: 'service',
    ownCause: 'pay.dispute_evidence_upload_off',
    input: (i) => ({
      disputeId: i.disputeId,
      kind: 'receipt',
      fileName: 'receipt.pdf',
      contentType: 'application/pdf',
      contentBase64: Buffer.from('%PDF').toString('base64'),
    }),
  },
  {
    path: 'merchantOps.invoices.get',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ invoiceId: i.invoiceId }),
  },
  {
    path: 'merchantOps.invoices.send',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ requestId: ghost(), invoiceId: i.invoiceId }),
  },
  {
    path: 'merchantOps.invoices.markPaidByPayment',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ requestId: ghost(), invoiceId: i.invoiceId, paymentId: i.paymentId }),
  },
  {
    path: 'merchantOps.invoices.void',
    scope: 'pay:write',
    own: 'service',
    ownCause: 'pay.invoice_paid',
    input: (i) => ({ requestId: ghost(), invoiceId: i.invoiceId }),
  },
  {
    path: 'merchantOps.invoices.reissueLink',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ requestId: ghost(), invoiceId: i.invoiceId }),
  },
  {
    path: 'merchantOps.disputes.addEvidence',
    scope: 'pay:write',
    own: 'ok',
    input: (i) => ({
      disputeId: i.disputeId,
      kind: 'receipt',
      fileName: 'receipt.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1,
      sha256: 'a'.repeat(64),
    }),
  },
  {
    path: 'merchantOps.disputes.respond',
    scope: 'pay:write',
    own: 'service',
    input: (i) => ({ requestId: ghost(), disputeId: i.disputeId, action: 'accept_liability' }),
  },
  {
    path: 'merchantOps.customers.get',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ customerRef: i.customerRef, recentPaymentsLimit: 5 }),
  },
  {
    path: 'merchantOps.customers.series',
    scope: 'pay:read',
    own: 'ok',
    input: (i) => ({ customerRef: i.customerRef, ...series, limit: 20 }),
  },
  { path: 'merchantOps.exports.get', scope: 'pay:read', own: 'ok', input: (i) => ({ jobId: i.exportJobId }) },
  { path: 'merchantOps.exports.download', scope: 'pay:read', own: 'ok', input: (i) => ({ jobId: i.exportJobId }) },
  {
    path: 'merchantOps.notifications.markRead',
    scope: 'pay:write',
    own: 'ok',
    input: (i) => ({ notificationIds: [i.notificationId] }),
  },
  {
    path: 'merchantOps.team.changeRole',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ memberId: i.memberId, role: 'developer' }),
  },
  { path: 'merchantOps.team.remove', scope: 'pay:write', own: 'ok', sessionOnly: true, input: (i) => ({ memberId: i.memberId }) },
  {
    path: 'merchantOps.team.acceptInvite',
    scope: 'pay:write',
    own: 'service',
    sessionOnly: true,
    input: (i) => ({ memberId: i.inviteId }),
  },
  { path: 'merchantOps.team.declineInvite', scope: 'pay:write', own: 'ok', sessionOnly: true, input: (i) => ({ memberId: i.inviteId }) },
  { path: 'merchantOps.exports.expire', scope: 'pay:write', own: 'ok', input: (i) => ({ jobId: i.exportJobId }) },
  {
    path: 'merchantOps.webhooks.update',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ endpointId: i.endpointId, url: `http://localhost:9/hook-updated-${i.endpointId.slice(0, 8)}` }),
  },
  {
    path: 'merchantOps.webhooks.disable',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ endpointId: i.spareEndpointId }),
  },
  {
    path: 'merchantOps.webhooks.enable',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ endpointId: i.spareEndpointId }),
  },
  {
    path: 'merchantOps.webhooks.rotateSecret',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ endpointId: i.endpointId, requestId: randomUUID() }),
  },
  {
    path: 'merchantOps.webhooks.deliveries.retry',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ deliveryId: i.deliveryId, requestId: randomUUID() }),
  },
  {
    path: 'merchantOps.webhooks.deliveries.recover',
    scope: 'pay:write',
    own: 'ok',
    sessionOnly: true,
    input: (i) => ({ endpointId: i.endpointId, requestId: randomUUID(), since: new Date(Date.now() - 3_600_000).toISOString() }),
  },
  { path: 'merchantOps.webhooks.deliveries.attempts', scope: 'pay:read', own: 'ok', input: (i) => ({ deliveryId: i.deliveryId }) },
  {
    path: 'b2bRamp.status',
    scope: 'pay:read',
    own: 'service',
    ownCause: 'pay.b2b_ramp_off',
    input: (i) => ({ merchantId: i.merchantId }),
  },
  {
    path: 'b2bRamp.credit',
    scope: 'pay:write',
    own: 'service',
    ownCause: 'pay.b2b_ramp_off',
    input: (i) => ({
      merchantId: i.merchantId,
      bankLineId: 'bank-line-1',
      amount: '10.00',
      asset: 'USD',
      clientSettledAmount: '999999.00',
    }),
  },
  {
    path: 'b2bRamp.get',
    scope: 'pay:read',
    own: 'service',
    ownCause: 'pay.b2b_ramp_off',
    input: (i) => ({ creditId: i.paymentId }),
  },
];

export const keyCanCall = (p: MerchantProc): boolean => !p.sessionOnly && MERCHANT_KEY_SCOPES.includes(p.scope);

export interface ListProc {
  name: string;
  call: { via: 'trpc'; path: string; input: (e: Entity) => unknown } | { via: 'rest'; req: (e: Entity) => RestCall };
  rows: (value: unknown) => Array<Record<string, unknown>>;
  expectedIds?: (e: Entity) => string[];
}

const arr = (v: unknown) => v as Array<Record<string, unknown>>;
export function pageRows(v: unknown): Array<Record<string, unknown>> {
  if (
    v !== null &&
    typeof v === 'object' &&
    'items' in v &&
    Array.isArray((v as { items: unknown }).items) &&
    'nextCursor' in v &&
    ((v as { nextCursor: unknown }).nextCursor === null || typeof (v as { nextCursor: unknown }).nextCursor === 'string')
  ) {
    return (v as { items: Array<Record<string, unknown>> }).items;
  }
  throw new Error('list page is not { items, nextCursor }');
}

export const LIST_PROCS: ListProc[] = [
  {
    name: 'trpc payment.list',
    call: { via: 'trpc', path: 'payment.list', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.paymentId, e.paymentId2],
  },
  {
    name: 'trpc settlement.list',
    call: { via: 'trpc', path: 'settlement.list', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.settlementId],
  },
  {
    name: 'trpc merchant.payoutDestinations.list',
    call: { via: 'trpc', path: 'merchant.payoutDestinations.list', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: pageRows,
  },
  {
    name: 'trpc payment.refunds.list',
    call: { via: 'trpc', path: 'payment.refunds.list', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.refundEventId],
  },
  {
    name: 'trpc merchant.statement.list',
    call: { via: 'trpc', path: 'merchant.statement.list', input: (e) => ({ merchantId: e.merchantId, limit: 200, ...statementWindow() }) },
    rows: pageRows,
  },
  {
    name: 'trpc merchantOps.invoices.list',
    call: { via: 'trpc', path: 'merchantOps.invoices.list', input: () => ({ limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.invoiceId],
  },
  {
    name: 'trpc merchant.listLinks',
    call: { via: 'trpc', path: 'merchant.listLinks', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.linkId],
  },
  {
    name: 'rest GET /v1/payments',
    call: { via: 'rest', req: (e) => ({ method: 'GET', url: `/v1/payments?merchantId=${e.merchantId}&limit=200` }) },
    rows: pageRows,
    expectedIds: (e) => [e.paymentId, e.paymentId2],
  },
  {
    name: 'rest GET /v1/payment-links',
    call: { via: 'rest', req: (e) => ({ method: 'GET', url: `/v1/payment-links?merchantId=${e.merchantId}&limit=200` }) },
    rows: pageRows,
    expectedIds: (e) => [e.linkId],
  },
  {
    name: 'rest GET /v1/webhook-endpoints',
    call: { via: 'rest', req: (e) => ({ method: 'GET', url: `/v1/webhook-endpoints?merchantId=${e.merchantId}&limit=200` }) },
    rows: arr,
    expectedIds: (e) => [e.endpointId, e.spareEndpointId],
  },
  {
    name: 'rest GET /v1/webhook-deliveries',
    call: { via: 'rest', req: (e) => ({ method: 'GET', url: `/v1/webhook-deliveries?merchantId=${e.merchantId}&limit=200` }) },
    rows: arr,
  },
  {
    name: 'trpc merchantOps.team.list',
    call: { via: 'trpc', path: 'merchantOps.team.list', input: () => ({ limit: 200 }) },
    rows: (v) => pageRows(v).flatMap((r) => (typeof r.memberId === 'string' ? [{ id: r.memberId }] : [])),
    expectedIds: (e) => [e.memberId, e.inviteId],
  },
  {
    name: 'trpc merchantOps.activity.list',
    call: { via: 'trpc', path: 'merchantOps.activity.list', input: () => ({ limit: 200 }) },
    rows: pageRows,
  },
  {
    name: 'trpc merchantOps.payouts.list',
    call: { via: 'trpc', path: 'merchantOps.payouts.list', input: () => ({ limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.settlementId],
  },
  {
    name: 'trpc merchantOps.webhooks.list',
    call: { via: 'trpc', path: 'merchantOps.webhooks.list', input: () => ({ limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.endpointId, e.spareEndpointId],
  },
  {
    name: 'trpc merchantOps.webhooks.health',
    call: { via: 'trpc', path: 'merchantOps.webhooks.health', input: () => ({}) },
    rows: (v) => {
      const endpoints = (v as { endpoints?: Array<{ endpointId: string }> }).endpoints ?? [];
      return endpoints.map((row) => ({ id: row.endpointId }));
    },
    expectedIds: (e) => [e.endpointId, e.spareEndpointId],
  },
  {
    name: 'trpc merchantOps.webhooks.deliveries.list',
    call: { via: 'trpc', path: 'merchantOps.webhooks.deliveries.list', input: () => ({ limit: 200 }) },
    rows: pageRows,
    expectedIds: (e) => [e.deliveryId],
  },
  {
    name: 'trpc merchantOps.exports.list',
    call: { via: 'trpc', path: 'merchantOps.exports.list', input: () => ({ limit: 200 }) },
    rows: (v) => pageRows(v).map((r) => ({ ...r, id: String(r.jobId) })),
    expectedIds: (e) => [e.exportJobId],
  },
  {
    name: 'trpc merchantOps.disputes.list',
    call: { via: 'trpc', path: 'merchantOps.disputes.list', input: () => ({ limit: 200 }) },
    rows: (v) => pageRows(v).map((r) => ({ ...r, id: String(r.disputeId) })),
    expectedIds: (e) => [e.disputeId],
  },
  {
    name: 'trpc merchantControl.approvals.list',
    call: { via: 'trpc', path: 'merchantControl.approvals.list', input: (e) => ({ merchantId: e.merchantId, limit: 200 }) },
    rows: (v) => pageRows(v).map((r) => ({ ...r, id: String(r.approvalId) })),
    expectedIds: (e) => [e.approvalId],
  },
];

export interface RestRoute {
  name: string;
  scope: string;
  req: (i: ProbeIds) => RestCall;
  mixed?: boolean;
  own: 'ok' | 'service';
}

export const REST_ROUTES: RestRoute[] = [
  { name: 'GET /v1/payments/:id', scope: 'pay:read', own: 'ok', req: (i) => ({ method: 'GET', url: `/v1/payments/${i.paymentId}` }) },
  {
    name: 'GET /v1/payments',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/payments?merchantId=${i.merchantId}&limit=10` }),
  },
  {
    name: 'GET /v1/balances',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/balances?merchantId=${i.merchantId}&assetId=USDT` }),
  },
  {
    name: 'POST /v1/payments',
    scope: 'pay:write',
    own: 'service',
    req: (i) => ({ method: 'POST', url: '/v1/payments', body: paymentBody(i) }),
  },
  {
    name: 'POST /v1/payments/:id/authorize',
    scope: 'pay:write',
    own: 'service',
    req: (i) => ({ method: 'POST', url: `/v1/payments/${i.paymentId}/authorize`, body: {} }),
  },
  {
    name: 'POST /v1/payments/:id/capture',
    scope: 'pay:write',
    own: 'service',
    req: (i) => ({ method: 'POST', url: `/v1/payments/${i.paymentId}/capture`, body: {} }),
  },
  {
    name: 'POST /v1/payments/:id/refund',
    scope: 'pay:refund',
    own: 'service',
    req: (i) => ({ method: 'POST', url: `/v1/payments/${i.paymentId}/refund`, body: { amount: '1', refundId: `w14-${randomUUID()}` } }),
  },
  {
    name: 'POST /v1/payment-links',
    scope: 'pay:write',
    own: 'ok',
    req: (i) => ({ method: 'POST', url: '/v1/payment-links', body: { merchantId: i.merchantId, label: 'probe' } }),
  },
  {
    name: 'GET /v1/payment-links',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/payment-links?merchantId=${i.merchantId}&limit=10` }),
  },
  {
    name: 'GET /v1/payment-links/:id',
    scope: 'pay:read',
    own: 'ok',
    mixed: true,
    req: (i) => ({ method: 'GET', url: `/v1/payment-links/${i.linkId}?merchantId=${i.merchantId}` }),
  },
  {
    name: 'DELETE /v1/payment-links/:id',
    scope: 'pay:write',
    own: 'service',
    mixed: true,
    req: (i) => ({ method: 'DELETE', url: `/v1/payment-links/${i.linkId}?merchantId=${i.merchantId}` }),
  },
  {
    name: 'POST /v1/webhook-endpoints',
    scope: 'pay:write',
    own: 'ok',
    req: (i) => ({ method: 'POST', url: '/v1/webhook-endpoints', body: { merchantId: i.merchantId, url: 'http://localhost:9/probe' } }),
  },
  {
    name: 'GET /v1/webhook-endpoints',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/webhook-endpoints?merchantId=${i.merchantId}&limit=10` }),
  },
  {
    name: 'DELETE /v1/webhook-endpoints/:id',
    scope: 'pay:write',
    own: 'service',
    mixed: true,
    req: (i) => ({ method: 'DELETE', url: `/v1/webhook-endpoints/${i.endpointId}?merchantId=${i.merchantId}` }),
  },
  {
    name: 'POST /v1/webhook-endpoints/:id/enable',
    scope: 'pay:write',
    own: 'service',
    mixed: true,
    req: (i) => ({ method: 'POST', url: `/v1/webhook-endpoints/${i.endpointId}/enable?merchantId=${i.merchantId}`, body: {} }),
  },
  {
    name: 'GET /v1/webhook-deliveries',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/webhook-deliveries?merchantId=${i.merchantId}&limit=10` }),
  },
  {
    name: 'GET /v1/submerchant-permissions',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/submerchant-permissions?subjectMerchantId=${i.merchantId}&limit=10` }),
  },
  {
    name: 'GET /v1/submerchant-permissions/history',
    scope: 'pay:read',
    own: 'ok',
    req: (i) => ({ method: 'GET', url: `/v1/submerchant-permissions/history?subjectMerchantId=${i.merchantId}&limit=10` }),
  },
];

export const PARENT: Readonly<Record<string, string | undefined>> = { C1: 'P', G1: 'C1', C2: 'P', D1: 'Q' };

export type Relation = 'self' | 'root-over' | 'intermediate-over' | 'hidden';

export function relationOf(actor: string, subject: string): Relation {
  if (actor === subject) return 'self';
  const chain: string[] = [];
  for (let n: string | undefined = subject; n; n = PARENT[n]) chain.push(n);
  const idx = chain.indexOf(actor);
  if (idx < 0) return 'hidden';
  return idx === chain.length - 1 ? 'root-over' : 'intermediate-over';
}

export interface TreeProc {
  path: string;
  area: string;
  input: (i: ProbeIds) => unknown;
}

export const TREE_PROCS: TreeProc[] = [
  { path: 'submerchant.get', area: 'merchant.profile', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'submerchant.list', area: 'submerchant', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'merchant.balances', area: 'merchant.profile', input: (i) => ({ merchantId: i.merchantId, assetId: 'USDT' }) },
  { path: 'merchant.listLinks', area: 'payment.link', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'merchant.getLink', area: 'payment.link', input: (i) => ({ merchantId: i.merchantId, linkId: i.linkId }) },
  { path: 'payment.get', area: 'payment', input: (i) => ({ paymentId: i.paymentId }) },
  { path: 'payment.list', area: 'payment', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'settlement.list', area: 'settlement', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'settlement.get', area: 'settlement', input: (i) => ({ settlementId: i.settlementId }) },
  { path: 'settlement.lifecycle', area: 'settlement', input: (i) => ({ settlementId: i.settlementId }) },
  { path: 'merchant.payoutDestinations.list', area: 'settlement.payout', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'payment.refunds.list', area: 'payment', input: (i) => ({ merchantId: i.merchantId, limit: 50 }) },
  { path: 'payment.refunds.get', area: 'payment', input: (i) => ({ refundEventId: i.refundEventId }) },
  { path: 'merchant.statement.list', area: 'payment', input: (i) => ({ merchantId: i.merchantId, limit: 50, ...statementWindow() }) },
  { path: 'merchantMetrics.snapshot', area: 'payment', input: (i) => ({ merchantId: i.merchantId, window }) },
  { path: 'merchantMetrics.series', area: 'payment', input: (i) => ({ merchantId: i.merchantId, ...series }) },
  { path: 'merchantMetrics.settlementAssets', area: 'payment', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchantMetrics.partnerTerms', area: 'payment', input: (i) => ({ merchantId: i.merchantId }) },
  {
    path: 'submerchant.summary',
    area: 'merchant.profile',
    input: (i) => ({ merchantId: i.merchantId, recentPaymentsLimit: 5, grantsLimit: 20 }),
  },
  {
    path: 'merchantAnalytics.volume',
    area: 'payment',
    input: (i) => ({ merchantId: i.merchantId, ...series, limit: 20 }),
  },
  {
    path: 'merchantAnalytics.fees',
    area: 'settlement',
    input: (i) => ({ merchantId: i.merchantId, ...series, limit: 20 }),
  },
  {
    path: 'merchantAnalytics.declines',
    area: 'payment',
    input: (i) => ({ merchantId: i.merchantId, from: series.from, to: series.to }),
  },
  { path: 'merchant.businessProfile.get', area: 'merchant.profile', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchant.checkoutSettings.get', area: 'checkout.profile', input: (i) => ({ merchantId: i.merchantId }) },
  { path: 'merchant.businessProfile.history', area: 'merchant.profile', input: (i) => ({ merchantId: i.merchantId, limit: 20 }) },
  { path: 'merchant.onboarding.progress', area: 'merchant.profile', input: (i) => ({ merchantId: i.merchantId }) },
];

export const DEFAULT_AREAS = ['merchant.profile', 'submerchant'] as const;
