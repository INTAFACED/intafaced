import type { Amount } from '@intafaced/ledger-client';
import type { SendDepth } from './chain-port.js';
import { RAIL_CAPABILITIES, RAIL_MODES } from '@intafaced/contracts/pay-call-schemas';

export type RailCapability = (typeof RAIL_CAPABILITIES)[number];

export type RailMode = (typeof RAIL_MODES)[number];

export interface RailHealth {
  readonly healthy: boolean;
  readonly latencyMs: number;
  readonly lastUpdate: Date;
  readonly reason?: string;
}

export interface PaymentInstrument {
  readonly kind: string;
  readonly token?: string;
  readonly address?: string;
}

export interface PaymentIntent {
  readonly paymentId: string;
  readonly merchantId: string;
  readonly amount: Amount;
  readonly assetId: string;
  readonly method: string;
  readonly instrument?: PaymentInstrument;
  readonly customerRef?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly receiveAt?: string;
}

export type PayoutRailStatus =
  | { readonly status: 'sent'; readonly railRef: string; readonly amount: Amount | null; readonly assetId: string | null }
  | { readonly status: 'reverted'; readonly railRef: string; readonly depth: number; readonly final: boolean }
  | { readonly status: 'not_sent' }
  | { readonly status: 'unknown' };

export type CaptureRailStatus =
  | {
      readonly status: 'captured';
      readonly railRef: string;
      readonly amount: Amount;
      readonly assetId: string;
      readonly at: Date;
      readonly funds?: RailResult['funds'];
    }
  | { readonly status: 'not_captured' }
  | { readonly status: 'unknown' };

export interface SettlementInstruction {
  readonly settlementId: string;
  readonly merchantId: string;
  readonly amount: Amount;
  readonly assetId: string;
  readonly window: string;
  readonly destination: PayoutDestination;
}

export interface PayoutDestination {
  readonly kind: string;
  readonly ref: string;
}

export type RailResultStatus =
  | 'pending'
  | 'authorized'
  | 'captured'
  | 'refunded'
  | 'paid_out'
  | 'failed'
  | 'partially_captured'
  | 'voided'
  | 'requires_action'
  | 'disputed'
  | 'reversed';

export interface RailNextAction {
  readonly kind: 'redirect' | 'challenge' | 'display_instruction';
  readonly url?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly expiresAt?: Date;
}

export interface RailResult {
  readonly ok: boolean;
  readonly railRef: string;
  readonly status: RailResultStatus;
  readonly amount: Amount;
  readonly assetId: string;
  readonly at: Date;
  readonly failureCode?: string;
  readonly failureReason?: string;
  readonly raw?: Readonly<Record<string, unknown>>;

  readonly nextAction?: RailNextAction;

  readonly remainingAuthorized?: Amount;

  readonly payerNames?: readonly (string | null)[];

  readonly funds?: { readonly state: 'pending'; readonly availableOn?: Date };
}

export interface RailWebhookRequest {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type RailEventType =
  | 'authorized'
  | 'captured'
  | 'refunded'
  | 'failed'
  | 'payout.completed'
  | 'capture.partial'
  | 'voided'
  | 'action.required'
  | 'dispute.opened'
  | 'dispute.won'
  | 'dispute.lost'
  | 'dispute.closed'
  | 'refund.reversed'
  | 'mandate.created'
  | 'mandate.revoked'
  | 'chain.reorged'
  | 'funds.available'
  | 'funds.pending'
  | 'payout.returned';

export interface RailEvent {
  readonly railId: string;
  readonly eventId: string;
  readonly type: RailEventType;
  readonly railRef: string;
  readonly amount?: Amount;
  readonly assetId?: string;
  readonly occurredAt: Date;
  readonly failureCode?: string;

  readonly disputeId?: string;

  readonly reasonCode?: string;

  readonly evidenceDueBy?: Date;

  readonly mandateRef?: string;

  readonly chain?: { readonly txHash: string; readonly logIndex: number; readonly confirmations: number };

  readonly payerName?: string;

  readonly availableOn?: Date;
}

export interface RailCaptureOptions {
  readonly authorized?: Amount;
}

export interface RailRefundOptions {
  readonly refundId?: string;
  readonly assetId?: string;
  readonly capturedTxHashes?: readonly string[];
}

export interface RailCaptureRequest {
  readonly ref: string;
  readonly amount: Amount;
  readonly final: boolean;
  readonly captureId?: string;
}

export interface RailVoidRequest {
  readonly ref: string;
  readonly reason?: string;
  readonly voidId?: string;
}

export const RAIL_DISPUTE_STATUSES = ['opened', 'evidence_required', 'under_review', 'won', 'lost', 'accepted', 'expired'] as const;
export type RailDisputeStatus = (typeof RAIL_DISPUTE_STATUSES)[number];

export interface RailDispute {
  readonly disputeId: string;
  readonly railRef: string;
  readonly status: RailDisputeStatus;
  readonly amount: Amount;
  readonly assetId: string;
  readonly reasonCode?: string;
  readonly openedAt: Date;
  readonly evidenceDueBy?: Date;
  readonly raw?: Readonly<Record<string, unknown>>;
}

export interface RailDisputeEvidence {
  readonly disputeId: string;
  readonly narrative?: string;
  readonly documents?: readonly string[];
  readonly submittedBy: string;
}

export interface RailMandate {
  readonly mandateRef: string;
  readonly scheme: string;
  readonly status: 'pending' | 'active' | 'revoked' | 'expired';
  readonly maxAmount?: Amount;
  readonly assetId?: string;
  readonly createdAt: Date;
  readonly expiresAt?: Date;
}

export interface RailMandateRequest {
  readonly mandateId: string;
  readonly merchantId: string;
  readonly instrument: PaymentInstrument;
  readonly scheme: string;
  readonly maxAmount?: Amount;
  readonly assetId?: string;
  readonly customerRef?: string;
}

export interface RailFxQuoteRequest {
  readonly fromAssetId: string;
  readonly toAssetId: string;
  readonly amount: Amount;
}

export interface RailFxQuote {
  readonly quoteId: string;
  readonly fromAssetId: string;
  readonly toAssetId: string;
  readonly sourceAmount: Amount;
  readonly targetAmount: Amount;
  readonly rateScaled: Amount;
  readonly quotedAt: Date;
  readonly expiresAt: Date;
}

export class RailOperationUnsupportedError extends Error {
  readonly code = 'pay.rail_operation_unsupported';

  constructor(
    readonly railId: string,
    readonly operation: RailCapability,
    readonly declared: readonly RailCapability[],
  ) {
    super(
      `Rail "${railId}" cannot ${operation}. NOTHING WAS ATTEMPTED and nothing needs unwinding.\n\n` +
        `Declared capabilities: ${declared.join(', ') || '(none)'}\n\n` +
        `This is not a decline. A decline is a real answer from a real counterparty and it arrives ` +
        `as a RailResult with ok: false, so a caller can retry it, route around it, or tell the ` +
        `merchant what the issuer said. This is the absence of an implementation, and it is thrown ` +
        `precisely so no caller can mistake it for the former — an execution port that answers ` +
        `plausibly while doing nothing reports movements that never happened.\n\n` +
        `IF THE RAIL SHOULD BE ABLE TO DO THIS: the adapter must both declare "${operation}" in its ` +
        `capabilities AND implement the corresponding method, then pass the conformance kit ` +
        `(services/svc-pay/src/rails/conformance.ts). Declaring without implementing is caught here ` +
        `rather than at the call site, because "declared but missing" is a half-finished deployment ` +
        `and it must read like one.\n\n` +
        `IF NO RAIL HERE CAN DO THIS: for card operations — partial capture, void, 3DS/SCA, disputes ` +
        `— the missing piece is a sponsor bank and an acquiring BIN. §13 lists that as socket ` +
        `"psp-partners" because it is a commercial relationship, not code: no library closes it, and ` +
        `the 2026-08-04 ADR settled that an orchestrator does not either.`,
    );
    this.name = 'RailOperationUnsupportedError';
  }
}

export function requireRailOperation(adapter: RailAdapter, operation: RailCapability, method: keyof RailAdapter): void {
  if (!supports(adapter, operation) || typeof adapter[method] !== 'function') {
    throw new RailOperationUnsupportedError(adapter.id, operation, adapter.capabilities);
  }
}

export async function capturePartial(adapter: RailAdapter, request: RailCaptureRequest): Promise<RailResult> {
  requireRailOperation(adapter, 'capture.partial', 'capturePartial');
  return adapter.capturePartial!(request);
}

export async function voidAuthorization(adapter: RailAdapter, request: RailVoidRequest): Promise<RailResult> {
  requireRailOperation(adapter, 'void', 'voidAuthorization');
  return adapter.voidAuthorization!(request);
}

export async function fetchDispute(adapter: RailAdapter, disputeId: string): Promise<RailDispute | null> {
  requireRailOperation(adapter, 'dispute', 'fetchDispute');
  return adapter.fetchDispute!(disputeId);
}

export async function submitDisputeEvidence(adapter: RailAdapter, evidence: RailDisputeEvidence): Promise<RailDispute> {
  requireRailOperation(adapter, 'dispute', 'submitDisputeEvidence');
  return adapter.submitDisputeEvidence!(evidence);
}

export async function acceptDispute(adapter: RailAdapter, disputeId: string): Promise<RailDispute> {
  requireRailOperation(adapter, 'dispute', 'acceptDispute');
  return adapter.acceptDispute!(disputeId);
}

export async function createMandate(adapter: RailAdapter, request: RailMandateRequest): Promise<RailMandate> {
  requireRailOperation(adapter, 'mandate', 'createMandate');
  return adapter.createMandate!(request);
}

export async function revokeMandate(adapter: RailAdapter, mandateRef: string): Promise<RailMandate> {
  requireRailOperation(adapter, 'mandate', 'revokeMandate');
  return adapter.revokeMandate!(mandateRef);
}

export async function quoteFx(adapter: RailAdapter, request: RailFxQuoteRequest): Promise<RailFxQuote> {
  requireRailOperation(adapter, 'fx', 'quoteFx');
  return adapter.quoteFx!(request);
}

export type PartnerNotKnown = { readonly known: false };
export interface AcquirerPartnerTerms {
  readonly reserveRule: PartnerNotKnown | { readonly known: true; readonly rollingReserveBps: number; readonly holdDays: number };
  readonly shortfallCover: PartnerNotKnown | { readonly known: true; readonly who: 'merchant' | 'partner' | 'house' };
  readonly currencies: PartnerNotKnown | { readonly known: true; readonly offered: readonly string[] };
  readonly instantPayout:
    | PartnerNotKnown
    | { readonly known: true; readonly offered: false }
    | {
        readonly known: true;
        readonly offered: true;
        readonly fee: PartnerNotKnown | { readonly known: true; readonly amount: Amount; readonly assetId: string };
      };
}

const NOT_KNOWN: PartnerNotKnown = Object.freeze({ known: false as const });
export const PARTNER_TERMS_NOT_KNOWN: AcquirerPartnerTerms = Object.freeze({
  reserveRule: NOT_KNOWN,
  shortfallCover: NOT_KNOWN,
  currencies: NOT_KNOWN,
  instantPayout: NOT_KNOWN,
});

export interface RailAdapter {
  readonly id: string;
  readonly capabilities: readonly RailCapability[];
  readonly refundIsIdempotentByRefundId?: boolean;
  readonly checksPayerName?: boolean;
  readonly usesMerchantReceivingWallet?: boolean;

  readonly mode: RailMode;

  health(): RailHealth;

  probe?(): Promise<RailProbeResult>;

  authorize(p: PaymentIntent): Promise<RailResult>;
  capture(ref: string, opts?: RailCaptureOptions): Promise<RailResult>;
  refund(ref: string, amount: Amount, opts?: RailRefundOptions): Promise<RailResult>;
  payout(s: SettlementInstruction): Promise<RailResult>;

  refundIdempotencyKey?(railRef: string, refundId: string): string;

  queryRefund?(idempotencyKey: string): Promise<PayoutRailStatus>;

  payoutIdempotencyKey?(s: SettlementInstruction): string;

  queryPayout?(idempotencyKey: string): Promise<PayoutRailStatus>;

  queryCapture?(railRef: string): Promise<CaptureRailStatus>;

  payoutDepth?(s: SettlementInstruction): Promise<SendDepth>;

  verifyWebhook(req: RailWebhookRequest): RailEvent | null;

  partnerTerms?(merchantId: string): AcquirerPartnerTerms;

  capturePartial?(request: RailCaptureRequest): Promise<RailResult>;

  voidAuthorization?(request: RailVoidRequest): Promise<RailResult>;

  fetchDispute?(disputeId: string): Promise<RailDispute | null>;

  submitDisputeEvidence?(evidence: RailDisputeEvidence): Promise<RailDispute>;

  acceptDispute?(disputeId: string): Promise<RailDispute>;

  createMandate?(request: RailMandateRequest): Promise<RailMandate>;

  revokeMandate?(mandateRef: string): Promise<RailMandate>;

  quoteFx?(request: RailFxQuoteRequest): Promise<RailFxQuote>;
}

export function supports(adapter: RailAdapter, capability: RailCapability): boolean {
  return adapter.capabilities.includes(capability);
}

export function isLive(adapter: RailAdapter): boolean {
  return adapter.mode === 'live';
}

export function isSandbox(adapter: RailAdapter): boolean {
  return adapter.mode === 'sandbox';
}

export function isAbsent(adapter: RailAdapter): boolean {
  return adapter.mode === 'absent';
}

export const VALUE_LEAVING_CAPABILITIES: readonly RailCapability[] = ['payout', 'refund'];

export const RAIL_HEALTH_MAX_STALENESS_MS = 30_000;

export const RAIL_HEALTH_STALE = 'rail.health_stale';
export const RAIL_RPC_UNSET = 'rail.rpc_unset';
export const RAIL_SANDBOX_ONLY = 'rail.sandbox_only';
export const RAIL_MARKED_DOWN = 'rail.marked_down';
export const RAIL_PROBE_FAILED = 'rail.probe_failed';

export interface RailProbeResult {
  readonly ok: boolean;
  readonly reason?: string;
}

export function railHealthStaleReason(ageMs: number): string {
  const age = Number.isFinite(ageMs) ? Math.max(0, Math.trunc(ageMs)) : 0;
  return `${RAIL_HEALTH_STALE} ageMs=${age}`;
}

export function railReasonCode(reason: string): string {
  const token = reason.trim().split(/\s+/)[0] ?? '';
  if (/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(token)) return token;
  return 'rail.unhealthy';
}

export function railUnusableReason(
  adapter: RailAdapter,
  now: Date = new Date(),
  maxStalenessMs = RAIL_HEALTH_MAX_STALENESS_MS,
): string | null {
  const health = adapter.health();
  const ageMs = now.getTime() - health.lastUpdate.getTime();
  if (Number.isFinite(ageMs) && ageMs > maxStalenessMs) return railHealthStaleReason(ageMs);
  if (!health.healthy) {
    const reason = health.reason?.trim() ?? '';
    return reason.length > 0 ? reason : 'rail.unhealthy';
  }
  return null;
}

const MONEY_BLOCKING_REASONS: ReadonlySet<string> = new Set([RAIL_HEALTH_STALE, RAIL_PROBE_FAILED, RAIL_MARKED_DOWN]);

export function isRailHealthBlockingCode(code: string): boolean {
  return MONEY_BLOCKING_REASONS.has(railReasonCode(code));
}

export function railBlockingReason(
  adapter: RailAdapter,
  now: Date = new Date(),
  maxStalenessMs = RAIL_HEALTH_MAX_STALENESS_MS,
): string | null {
  const reason = railUnusableReason(adapter, now, maxStalenessMs);
  if (!reason) return null;
  return isRailHealthBlockingCode(reason) ? reason : null;
}

export function railRefusalIfBlocking(
  adapter: RailAdapter,
  input: { amount: Amount; assetId: string; railRef?: string; at?: Date },
): RailResult | null {
  const at = input.at ?? new Date();
  const reason = railBlockingReason(adapter, at);
  if (!reason) return null;
  return railFailure({
    railRef: input.railRef ?? '',
    amount: input.amount,
    assetId: input.assetId,
    failureCode: railReasonCode(reason),
    failureReason: reason,
    at,
  });
}

export function isUsable(adapter: RailAdapter, now: Date = new Date(), maxStalenessMs = RAIL_HEALTH_MAX_STALENESS_MS): boolean {
  return railUnusableReason(adapter, now, maxStalenessMs) === null;
}

export function railFailure(input: {
  railRef: string;
  amount: Amount;
  assetId: string;
  failureCode: string;
  failureReason: string;
  at?: Date;
  raw?: Readonly<Record<string, unknown>>;
}): RailResult {
  return {
    ok: false,
    railRef: input.railRef,
    status: 'failed',
    amount: input.amount,
    assetId: input.assetId,
    at: input.at ?? new Date(),
    failureCode: input.failureCode,
    failureReason: input.failureReason,
    raw: input.raw,
  };
}
export { RAIL_CAPABILITIES, RAIL_MODES };
