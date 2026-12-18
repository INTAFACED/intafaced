import { jsonValueSchema } from '@intafaced/contracts/procedure-strict-schema';
import { z } from 'zod';
import { contractEscrowOffer, contractTermsFor, type ContractEscrowSetting } from './contract-escrow.js';
import { AuthError, requireMfa, type Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { mergeRouters, router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecords, type RefusalOf, type ServiceParts, mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  P2P_MERCHANTS_PRESENCE,
  P2P_OFFER,
  P2P_PROCEDURES,
  P2P_REMARK_CASE,
  P2P_REVIEW,
  P2P_SHARE_LINK,
  P2P_TRADE,
  P2P_TRADE_MISMATCH,
  P2P_TRADE_REMINDERS,
} from '@intafaced/contracts/p2p-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { checkAccess, enabledFiat } from '@intafaced/config';
import { asKycTier } from './posting-eligibility.js';
import { formatAmount, mulBps, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import { resolvedAdPrice } from './price-guard.js';
import {
  ActionApprovalConsumeError,
  consumeDisputeResolveApproval,
  p2pActionPayloadHash,
  readApprovalIds,
  type ActionApprovalConsumer,
  unwiredApprovalConsumer,
} from './action-approval-consume.js';
import { OpsReads } from './ops/ops-reads.js';
import type { P2pErasure } from './erasure.js';
import {
  P2pError,
  PricingError,
  unknownTrade,
  TradeStateError,
  evidenceVisibleTo,
  type DisputeRecord,
  type P2pService,
  type RemarkCase,
  type ShareLinkRecord,
} from './p2p-service.js';
import { InstrumentError, methodIdFromOfferEntry, parseFieldSpecs, type MethodSettlement } from './instruments.js';
import type { BoardSort } from './customer-depth.js';
import type { Presence } from './merchant-console.js';
import { TakeGateError, unwiredTakeGate, type TakeGate } from './take-eligibility.js';
import type { InstrumentService } from './instrument-service.js';
import { assertModerator, isModerationConfigured, isModerator } from './moderation-auth.js';
import { TakeStepUpError, unwiredTakeStepUp, type TakeStepUp, type TakeStepUpCaller } from './take-step-up.js';
import { unwiredReleaseStepUp, type ReleaseStepUp } from './release-step-up.js';
import { unwiredInstrumentStepUp, type InstrumentStepUp } from './instrument-step-up.js';
import type { PublicProfileLookup } from './public-profile.js';
import type { ReminderState } from './seller-reminders.js';
import type { MismatchReport } from './amount-mismatch.js';
import { moderationOnPublicDoor } from './moderation-honesty.js';
import {
  ceilingOnWire,
  limitsConfigured,
  limitsOnWire,
  NO_OFFER_LIMITS,
  offerLimitsPosture,
  type OfferLimitPolicy,
} from './merchant-limits.js';
import { isActiveMerchant, programmeVouch, reputationOnPublicDoor } from './merchant-programme.js';
import { COMPLETION_DEFINITION } from './completion-rate.js';
import { displayStatus, tabOf } from './order-list.js';
import type { MerchantEvent, MerchantRecord, MerchantService } from './merchant-service.js';
import { BlockRfqError, type BlockRfqService } from './block-rfq.js';
import type { ReviewRecord } from './reviews.js';
import { refuseLiveOffersUntilOwnerKms } from './instrument-kms.js';
import { AdvertiserTermsError } from './advertiser-terms.js';
import { instrumentKeyHealth } from './instrument-key-provider.js';
import { cancelReasonOf } from './cancel-reasons.js';
import {
  P2P_OPS_OFFERS,
  P2P_OPS_TRADES,
  P2P_OPS_LATE_SETTLEMENTS,
  P2P_OPS_COUNTS,
  P2P_OPS_DISPUTE_RATE24H,
} from '@intafaced/contracts/p2p-ops-procedures';
import { evidenceOutput, disputeOutput } from '@intafaced/contracts/p2p-call-schemas';
import {
  P2P_DISPUTES_BACKLOG,
  P2P_DISPUTES_LIST,
  P2P_DISPUTES_ESCALATE,
  P2P_DISPUTES_GET,
  P2P_DISPUTES_RESOLVE,
  P2P_DISPUTES_CONTRACT_RULING,
  P2P_DISPUTES_OPEN,
  P2P_DISPUTES_APPEND_EVIDENCE,
} from '@intafaced/contracts/p2p-disputes-procedures';

export type P2pRouterOptions = {
  moderatorUserIds?: readonly string[];
  offerLimits?: OfferLimitPolicy;
  blockRfq?: BlockRfqService;
  approvals?: ActionApprovalConsumer;
  instrumentKeyProvider?: 'none' | 'local-test';
  publicProfile?: PublicProfileLookup;
  chatNotify?: {
    messageSent(input: { tradeId: string; messageId: string; senderId: string; recipientIds: string[] }): Promise<void>;
  };
  opsReads?: OpsReads;
  disputeResolveRequiresApproval?: boolean;
  takeGate?: TakeGate;
  takeStepUp?: TakeStepUp;
  releaseStepUp?: ReleaseStepUp;
  instrumentStepUp?: InstrumentStepUp;
  contractEscrow?: ContractEscrowSetting;
};

const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18dp');

const presentPresence = (presence: Presence): ProcedureOutput<typeof P2P_MERCHANTS_PRESENCE> => ({
  ...presence,
  nextChangeAt: presence.nextChangeAt ? presence.nextChangeAt.toISOString() : null,
  updatedAt: presence.updatedAt ? presence.updatedAt.toISOString() : null,
});

const takeAmountOf = (input: { amount?: string; fiatAmount?: string }): { amount: Amount } | { fiatAmount: Amount } =>
  input.amount !== undefined ? { amount: parseAmount(input.amount) } : { fiatAmount: parseAmount(input.fiatAmount!) };

function toShareLinkOut<T extends ShareLinkRecord>(
  link: T,
): z.infer<typeof P2P_SHARE_LINK> & (T extends { token: string } ? { token: string } : unknown) {
  return {
    id: link.id,
    offerId: link.offerId,
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt.toISOString(),
    revokedAt: link.revokedAt?.toISOString() ?? null,
    ...('token' in link ? { token: (link as { token: string }).token } : {}),
  } as never;
}

const blockQuoteOutput = z.object({
  quoteId: z.string().guid(),
  makerId: z.string(),
  takerId: z.string(),
  side: z.enum(['buy', 'sell']),
  asset: z.string(),
  fiatCurrency: z.string(),
  size: amountString,
  price: amountString,
  notional: amountString,
  createdAt: z.string(),
  expiresAt: z.string(),
  lifecycle: z.enum(['open', 'bound', 'expired']),
  acceptedAt: z.string().nullable(),
  fillPrice: amountString.nullable(),
  capacity: z.enum(['principal', 'matched_principal', 'agency']),
  firmness: z.literal('firm'),
  lastLook: z.literal(false),
  bookFill: z.literal(false),
  midInvented: z.literal(false),
});

type OfferOut = z.infer<typeof P2P_OFFER>;
type TradeOut = z.infer<typeof P2P_TRADE>;

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;

  if (err instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }

  if (err instanceof TakeStepUpError) {
    const code = err.code === 'p2p.step_up_unverifiable' ? 'PRECONDITION_FAILED' : 'FORBIDDEN';
    return new TRPCError({ code, message: err.message, cause: err });
  }

  if (err instanceof AdvertiserTermsError) {
    const code =
      err.code === 'p2p.terms_not_accepted' ? 'FORBIDDEN' : err.code === 'p2p.terms_version_stale' ? 'CONFLICT' : 'PRECONDITION_FAILED';
    return new TRPCError({ code, message: err.message, cause: err });
  }

  if (err instanceof TakeGateError) {
    switch (err.code) {
      case 'p2p.contact_required':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
    }
  }

  if (err instanceof InstrumentError) {
    switch (err.code) {
      case 'p2p.instrument_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'p2p.instrument_slot_taken':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      case 'p2p.holder_name_unverified':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'p2p.holder_name_unverifiable':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      case 'p2p.instrument_retention_unset':
      case 'p2p.instrument_list_limit_unset':
      case 'p2p.method_schema_list_limit_unset':
      case 'p2p.access_log_limit_unset':
      case 'p2p.purge_snapshots_limit_unset':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      case 'p2p.take_refused':
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof TradeStateError) {
    return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
  }

  if (err instanceof PricingError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }

  if (err instanceof BlockRfqError) {
    switch (err.code) {
      case 'p2p.rfq_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'p2p.rfq_not_a_party':
      case 'p2p.rfq_self_trade':
      case 'p2p.trading_disabled':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'p2p.rfq_expired':
      case 'p2p.rfq_already_bound':
      case 'p2p.rfq_terms_conflict':
      case 'p2p.rfq_last_look_forbidden':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof P2pError) {
    switch (err.code) {
      case 'p2p.offer_not_found':
      case 'p2p.quote_not_found':
      case 'p2p.trade_not_found':
      case 'p2p.dispute_not_found':
      case 'p2p.user_not_found':
      case 'p2p.appeal_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'p2p.not_a_party':
      case 'p2p.not_the_seller':
      case 'p2p.not_the_buyer':
      case 'p2p.self_trade':
      case 'p2p.trading_disabled':
      case 'p2p.not_a_moderator':
      case 'p2p.remark_not_payee':
      case 'p2p.blocked':
      case 'p2p.contact_self':
      case 'p2p.appeal_self_decision':
      case 'p2p.requirement_not_met':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'p2p.moderation_unreachable':
      case 'p2p.public_profile_unavailable':
      case 'p2p.chat_thread_unset':
      case 'p2p.chat_attachment_unwired':
      case 'p2p.chat_list_limit_unset':
      case 'p2p.instrument_kms_required':
      case 'p2p.escrow_terms_unproven':
      case 'p2p.escrow_lock_uncertain':
      case 'p2p.fee_bps_unset':
      case 'p2p.offer_list_limit_unset':
      case 'p2p.dispute_list_limit_unset':
      case 'p2p.late_settlements_list_limit_unset':
      case 'p2p.trade_list_limit_unset':
      case 'p2p.config_unset':
      case 'p2p.content_rules_invalid':
      case 'p2p.posting_thresholds_invalid':
      case 'p2p.export_format_unbuilt':
      case 'p2p.ops_offers_limit_unset':
      case 'p2p.ops_trades_limit_unset':
      case 'p2p.ops_count_invalid':
      case 'p2p.dispute_resolve_no_four_eyes':
      case 'p2p.dispute_resolve_approval_mismatch':
      case 'p2p.sweep_settlements_limit_unset':
      case 'p2p.sweep_deadlines_limit_unset':
      case 'p2p.merchant_history_limit_unset':
      case 'p2p.escrow_deadline_unset':
      case 'p2p.instrument_retention_unset':
      case 'p2p.payment_deadline_unset':
      case 'p2p.release_deadline_unset':
      case 'p2p.dispute_sla_unset':
      case 'p2p.dispute_escalation_recheck_unset':
      case 'p2p.sweep_interval_unset':
      case 'p2p.verification_limits_unset':
      case 'p2p.verification_limits_invalid':
      case 'p2p.verification_level_unwired':
      case 'p2p.security_change_lock_unset':
      case 'p2p.invalid_security_change_lock':
      case 'p2p.security_change_lock_unwired':
      case 'p2p.review_list_limit_unset':
      case 'rail.bank':
      case 'p2p.method_not_rail_validated':
      case 'p2p.owner_decision_pending':
      case 'p2p.counterparty_unverifiable':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      case 'p2p.merchant_not_found':
      case 'p2p.offer_private':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'p2p.merchant_ineligible':
      case 'p2p.merchant_reason_required':
      case 'p2p.quote_mismatch':
      case 'p2p.content_rule_violation':
      case 'p2p.posting_threshold_not_met':
      case 'p2p.methods_over_cap':
      case 'p2p.schedule_invalid':
      case 'p2p.bulk_scope_invalid':
      case 'p2p.cancel_reason_invalid':
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
      case 'p2p.merchant_exists':
      case 'p2p.merchant_transition_invalid':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      case 'p2p.cancel_after_paid':
      case 'p2p.dispute_already_open':
      case 'p2p.dispute_already_resolved':
      case 'p2p.dispute_resolve_approval_consumed':
      case 'p2p.trade_exists':
      case 'p2p.quote_expired':
      case 'p2p.quote_changed':
      case 'p2p.active_order_cap':
      case 'p2p.buying_restricted':
      case 'p2p.offer_has_open_trades':
      case 'p2p.maker_offline':
      case 'p2p.counterparty_unavailable':
      case 'p2p.share_link_expired':
      case 'p2p.share_link_revoked':
      case 'p2p.remind_too_early':
      case 'p2p.remind_rate_limited':
      case 'p2p.mismatch_report_exists':
      case 'p2p.rail_mismatch':
      case 'p2p.insufficient_balance':
      case 'p2p.offer_unfunded':
      case 'p2p.idempotency_conflict':
      case 'p2p.idempotency_in_progress':
      case 'p2p.erase_blocked':
      case 'p2p.erase_raced':
      case 'p2p.appeal_used':
      case 'p2p.appeal_decided':
      case 'p2p.block_open_order':
      case 'p2p.review_exists':
      case 'p2p.method_in_use':
      case 'p2p.remark_case_exists':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      case 'p2p.receipt_quota_reached':
      case 'p2p.export_quota_reached':
      case 'p2p.edit_quota_reached':
        return new TRPCError({ code: 'TOO_MANY_REQUESTS', message: err.message, cause: err });
      case 'p2p.offer_not_active':
      case 'p2p.offer_update_empty':
      case 'p2p.offer_cursor_invalid':
      case 'p2p.reason_required':
      case 'p2p.appeal_not_eligible':
      case 'p2p.cursor_invalid':
      case 'p2p.filter_invalid':
      case 'p2p.export_range_too_large':
      case 'p2p.export_too_many_rows':
      case 'p2p.receipt_not_available':
      case 'p2p.ops_cursor_invalid':
      case 'p2p.chat_text_required':
      case 'p2p.remark_invalid':
      case 'p2p.export_range_invalid':
      case 'p2p.offer_method_unsupported':
      case 'p2p.verification_limit_currency':
      case 'p2p.verification_order_min':
      case 'p2p.verification_order_max':
      case 'p2p.verification_daily_limit':
      case 'p2p.verification_lifetime_limit':
      case 'p2p.pair_limit_exceeded':
      case 'p2p.method_delisted':
      case 'p2p.non_instant_not_accepted':
      case 'p2p.dispute_before_settlement':
      case 'p2p.floating_not_allowed_for_method':
      case 'p2p.release_window_out_of_bounds':
      case 'p2p.offer_limit_exceeded':
      case 'p2p.invalid_fee_bps':
      case 'p2p.invalid_escrow_deadline':
      case 'p2p.invalid_instrument_retention':
      case 'p2p.invalid_payment_deadline':
      case 'p2p.invalid_release_deadline':
      case 'p2p.invalid_dispute_sla':
      case 'p2p.invalid_dispute_escalation_recheck':
      case 'p2p.invalid_sweep_interval':
      case 'p2p.release_unpostable':
      case 'p2p.dispute_evidence_rejected':
      case 'p2p.review_not_eligible':
      case 'p2p.explanation_required':
      case 'p2p.ruling_not_attributed':
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
      case 'p2p.contract_escrow_unavailable':
      case 'p2p.ledger_escrow_off':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
      case 'p2p.escrow_contract_held':
      case 'p2p.escrow_deal_mismatch':
      case 'p2p.escrow_kind_immutable':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      case 'p2p.escrow_missing':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
      case 'p2p.trade_moved':
        return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
    }
  }

  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed', cause: err });
}

const p2pRefusal: RefusalOf = (err) => {
  if (err instanceof TRPCError) return undefined;
  const code = err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : 'p2p.request_failed';
  return { code, error: toTrpcError(err) };
};

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toTrpcError(err);
  }
}

function toRemarkCaseOut(report: RemarkCase): z.infer<typeof P2P_REMARK_CASE> {
  return { ...report, openedAt: report.openedAt.toISOString() };
}

function toReviewOut(row: ReviewRecord, viewerId?: string): z.infer<typeof P2P_REVIEW> {
  const party = viewerId === undefined || viewerId === row.authorId || viewerId === row.subjectId;
  return {
    id: row.id,
    tradeId: party ? row.tradeId : null,
    authorId: party ? row.authorId : null,
    subjectId: row.subjectId,
    rating: row.rating,
    comment: row.comment,
    explanation: row.explanation,
    reply: row.reply,
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    hidden: row.hidden,
    hiddenReason: party ? row.hiddenReason : null,
  };
}

const inlineSchema1 = z
  .object({
    takerId: z.string().guid(),
    side: z.enum(['buy', 'sell']),
    asset: z.string().min(1).max(16),
    fiatCurrency: z.string().length(3),
    size: amountString,
    price: amountString,
    expiresAt: z.string().min(1),
    capacity: z.string().optional(),
    firmness: z.string().optional(),
    lastLook: z.union([z.boolean(), z.string()]).optional(),
  })
  .strict();
const inlineSchema2 = z.object({ quoteId: z.string().guid(), assertedPrice: amountString.optional() }).strict();
const inlineSchema3 = z.object({ quoteId: z.string().guid() }).strict();
const inlineSchema4 = z.object({ quoteId: z.string().guid() }).strict();
const inlineSchema5 = z
  .object({
    quoteId: z.string().guid(),
    allocations: z.array(z.object({ receivingAccount: z.string().min(1).max(120) }).passthrough()).min(1),
  })
  .strict();
const inlineSchema6 = z
  .object({
    quoteId: z.string().guid(),
    receivingAccount: z.string().min(1).max(120),
  })
  .strict();
const inlineSchema7 = z.object({ limit: z.number().int().min(1).max(200) });
const inlineSchema8 = z.object({ cases: z.array(P2P_REMARK_CASE) });
const inlineSchema10 = z
  .object({
    status: z.enum(['open', 'resolved']).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().max(200).nullable().optional(),
  })
  .optional();
const inlineSchema11 = z.object({ disputes: z.array(disputeOutput), nextCursor: z.string().nullable() });
const inlineSchema12 = z.object({
  userId: z.string(),
  at: z.string(),
  offers: z.array(z.unknown()),
  trades: z.array(z.unknown()),
  disputes: z.array(z.unknown()),
  orderReviews: z.array(z.unknown()),
  remarkCases: z.array(z.unknown()),
  offerEdits: z.array(z.unknown()),
  shareLinks: z.array(z.unknown()),
  presence: z.unknown().nullable(),
  bulkRuns: z.array(z.unknown()),
  reputation: z.unknown().nullable(),
  instruments: z.array(z.unknown()),
  riskAcceptances: z.array(z.unknown()),
  notCovered: z.array(z.string()),
});
const inlineSchema13 = z.object({
  userId: z.string(),
  at: z.string(),
  erased: z.array(z.object({ category: z.string(), rows: z.number().int() })),
  retained: z.array(z.object({ category: z.string(), rows: z.number().int(), reason: z.string() })),
});

export function createP2pRouter(
  p2p: P2pService,
  instruments: InstrumentService,
  erasure?: P2pErasure,
  options: P2pRouterOptions = {},
  merchants?: MerchantService,
) {
  const moderatorUserIds = options.moderatorUserIds ?? [];
  const offerLimits = options.offerLimits ?? NO_OFFER_LIMITS;
  const blockRfq = options.blockRfq;
  const publicProfile = options.publicProfile;
  const chatNotify = options.chatNotify;
  const approvals = options.approvals ?? unwiredApprovalConsumer();
  const opsReads = options.opsReads;
  const disputeResolveRequiresApproval = options.disputeResolveRequiresApproval === true;
  const takeGate = options.takeGate ?? unwiredTakeGate();
  const takeStepUp = options.takeStepUp ?? unwiredTakeStepUp();
  const releaseStepUp = options.releaseStepUp ?? unwiredReleaseStepUp();
  const instrumentStepUp = options.instrumentStepUp ?? unwiredInstrumentStepUp();
  const contractEscrow: ContractEscrowSetting = options.contractEscrow ?? { tokens: null, reader: null };
  const stepUpCaller = (principal: Principal): TakeStepUpCaller => ({
    userId: principal.userId,
    sessionId: principal.sid,
    viaApiKey: principal.kid !== undefined,
  });

  const requireOpsReads = (): OpsReads => {
    if (!opsReads) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'p2p.ops_reads_unwired' });
    }
    return opsReads;
  };

  /** Support reads the deal from the chain and the order follows it, so nobody rules on a deal that already moved. */
  const followDeal = async (ctx: Pick<Context, 'forwardedPrincipal'>, tradeId: string) => {
    const { contract } = await p2p.getTrade(tradeId);
    if (!contract?.dealId) throw new P2pError('This order is not held by a contract deal', 'p2p.escrow_deal_mismatch');
    const { reader } = contractEscrow;
    if (!reader) throw new P2pError('svc-protocol is not connected (PROTOCOL_URL is unset)', 'p2p.contract_escrow_unavailable');
    const deal = await reader.deal(ctx, contract.dealId);
    await p2p.syncContractDeal({ tradeId, by: 'support', deal });
    return { deal, reader, judge: contract.judge };
  };

  const mapDisputeApprovalError = (err: unknown): never => {
    if (err instanceof P2pError) throw err;
    if (err instanceof ActionApprovalConsumeError) {
      const message = err.message.toLowerCase();
      if (message.includes('already consumed') || message.includes('action_approval.consumed')) {
        throw new P2pError(`p2p.dispute_resolve_approval_consumed — ${err.message}`, 'p2p.dispute_resolve_approval_consumed');
      }
      if (message.includes('payload') || message.includes('target_mismatch') || message.includes('not p2p.dispute_resolve')) {
        throw new P2pError(`p2p.dispute_resolve_approval_mismatch — ${err.message}`, 'p2p.dispute_resolve_approval_mismatch');
      }
      throw new P2pError(`p2p.dispute_resolve_no_four_eyes — ${err.message}`, 'p2p.dispute_resolve_no_four_eyes');
    }
    throw err;
  };

  const consumeOperatorApproval = async (
    cmd: { readonly approvalId?: string | null; readonly operationId?: string | null },
    actionType: string,
    fields: Record<string, string>,
  ): Promise<string> => {
    const ids = readApprovalIds(cmd);
    const consumed = await approvals.consume({
      approvalId: ids.approvalId,
      operationId: ids.operationId,
      payloadHash: p2pActionPayloadHash(actionType, fields),
      targetService: 'svc-p2p',
      targetId: actionType,
      expectedVersion: '1',
    });
    if (!consumed.approverId?.trim() || consumed.approverId.trim().toLowerCase() === consumed.requesterId.trim().toLowerCase()) {
      throw new ActionApprovalConsumeError(
        'consumed approval has no distinct approver; the requester does not confirm the mutate',
        'action_approval.consume_failed',
      );
    }
    return consumed.approverId.trim();
  };

  const requireBlockRfq = (): BlockRfqService => {
    if (!blockRfq) {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'P2P block/RFQ is not wired in this deployment.',
      });
    }
    return blockRfq;
  };

  const requireMerchants = (): MerchantService => {
    if (!merchants) {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'The P2P merchant programme is not enabled in this deployment.',
      });
    }
    return merchants;
  };

  const presentOffers = async (offers: ReadonlyArray<Awaited<ReturnType<P2pService['getOffer']>>>): Promise<OfferOut[]> => {
    const [counts, settlements] = await Promise.all([p2p.releasedTradeCounts(offers.map((o) => o.id)), boardSettlements(offers)]);
    return offers.map((offer) => toOfferOut(offer, counts.get(offer.id) ?? 0, settlements));
  };
  const presentOffer = async (offer: Awaited<ReturnType<P2pService['getOffer']>>): Promise<OfferOut> => (await presentOffers([offer]))[0]!;

  const boardSettlements = async (offers: ReadonlyArray<{ methods: readonly unknown[] }>) =>
    instruments.boardSettlements(
      offers.flatMap((offer) => offer.methods.map(methodIdFromOfferEntry).filter((id): id is string => id !== null)),
    );

  const presentBoard = async (
    viewerId: string,
    input:
      | {
          asset?: string;
          fiatCurrency?: string;
          side?: 'buy' | 'sell';
          limit?: number;
          methodId?: string;
          makerId?: string;
          minFiat?: string;
          fiatAmount?: string;
          sort?: BoardSort;
          cursor?: string | null;
        }
      | undefined,
    includeCursor: boolean,
  ) => {
    const page = await p2p.listOfferBoard({
      ...(input?.asset ? { asset: input.asset } : {}),
      ...(input?.fiatCurrency ? { fiatCurrency: input.fiatCurrency } : {}),
      ...(input?.side ? { side: input.side } : {}),
      ...(input?.methodId ? { methodId: input.methodId } : {}),
      ...(input?.makerId ? { makerId: input.makerId } : {}),
      ...(input?.minFiat ? { minFiat: input.minFiat } : {}),
      ...(input?.fiatAmount ? { fiatAmount: input.fiatAmount } : {}),
      ...(input?.sort ? { sort: input.sort } : {}),
      ...(includeCursor && input?.cursor ? { cursor: input.cursor } : {}),
      limit: input?.limit,
      viewerId,
    });
    const [counts, settlements] = await Promise.all([
      p2p.releasedTradeCounts(page.offers.map((offer) => offer.id)),
      boardSettlements(page.offers),
    ]);
    const references = new Map<string, Promise<Amount | null>>();
    const referenceFor = (asset: string, fiat: string) => {
      const key = `${asset}/${fiat}`;
      if (!references.has(key)) {
        references.set(
          key,
          p2p.referencePrice(asset, fiat).catch(() => null),
        );
      }
      return references.get(key)!;
    };
    const floatingPrices = async (offer: (typeof page.offers)[number]) => {
      const reference = await referenceFor(offer.asset, offer.fiatCurrency);
      return {
        referencePrice: reference === null ? null : formatAmount(reference),
        resolvedPrice: reference === null ? null : formatAmount(resolvedAdPrice(offer, reference)),
      };
    };
    return {
      offers: await Promise.all(
        page.offers.map(async (offer) => ({
          ...toOfferOut(offer, counts.get(offer.id) ?? 0, settlements),
          ...(offer.priceType === 'float' ? await floatingPrices(offer) : {}),
        })),
      ),
      nextCursor: page.nextCursor,
    };
  };

  const requireUser = (ctx: { principal?: { userId?: string } | null }): string => {
    const userId = ctx.principal?.userId;
    if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'This action is about your own account, so it needs one.' });
    return userId;
  };

  const toMerchantOut = (r: MerchantRecord) => ({
    userId: r.userId,
    status: r.status,
    appliedCompletionRate: r.appliedCompletionRate,
    appliedTradesTotal: r.appliedTradesTotal,
    appliedAt: r.appliedAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
  });
  const moderationPublic = moderationOnPublicDoor(isModerationConfigured(moderatorUserIds));
  const offerLimitsConfigured = limitsConfigured(offerLimits);
  const offerLimitsPostureValue = offerLimitsPosture(offerLimits);

  const merchantApi = async ({ principal }: Context): Promise<void> => {
    if (!principal?.kid) return;
    let record: MerchantRecord | null;
    try {
      record = await requireMerchants().get(principal.userId);
    } catch (err) {
      if (err instanceof TRPCError) throw err;
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', cause: err });
    }
    if (!record || !isActiveMerchant(record.status)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'P2P API-key access requires current approved merchant standing. Use an interactive session to review or apply.',
      });
    }
  };

  const p2pParts: ServiceParts = { refusalOf: p2pRefusal, checks: { merchantApi } };

  const merchantApiProcedure = (scope: 'p2p:read' | 'p2p:write') => scopedProcedure(scope, { module: 'p2p', check: merchantApi });

  const toHeaderOut = (i: Awaited<ReturnType<InstrumentService['createInstrument']>>) => ({
    id: i.id,
    methodId: i.methodId,
    country: i.country,
    fiatCurrency: i.fiatCurrency,
    label: i.label,
    status: i.status,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
    removedAt: i.removedAt?.toISOString() ?? null,
  });

  const handWritten = router({
    rfq: router({
      quote: merchantApiProcedure('p2p:write')
        .input(inlineSchema1)
        .output(blockQuoteOutput)
        .mutation(async ({ ctx, input }) =>
          guard(async () =>
            requireBlockRfq().quote(ctx.principal, {
              takerId: input.takerId,
              side: input.side,
              asset: input.asset,
              fiatCurrency: input.fiatCurrency,
              size: input.size,
              price: input.price,
              expiresAt: input.expiresAt,
              capacity: input.capacity,
              firmness: input.firmness,
              lastLook: input.lastLook,
            }),
          ),
        ),

      accept: merchantApiProcedure('p2p:write')
        .input(inlineSchema2)
        .output(blockQuoteOutput)
        .mutation(async ({ ctx, input }) =>
          guard(async () =>
            requireBlockRfq().accept(ctx.principal, {
              quoteId: input.quoteId,
              ...(input.assertedPrice === undefined ? {} : { assertedPrice: input.assertedPrice }),
            }),
          ),
        ),

      expire: merchantApiProcedure('p2p:write')
        .input(inlineSchema3)
        .output(blockQuoteOutput)
        .mutation(async ({ ctx, input }) => guard(async () => requireBlockRfq().expire(ctx.principal, { quoteId: input.quoteId }))),

      get: merchantApiProcedure('p2p:read')
        .input(inlineSchema4)
        .output(blockQuoteOutput)
        .query(async ({ ctx, input }) => guard(async () => requireBlockRfq().get(ctx.principal, input.quoteId))),

      allocate: merchantApiProcedure('p2p:write')
        .input(inlineSchema5)
        .mutation(async ({ ctx, input }) =>
          guard(async () =>
            requireBlockRfq().allocate(ctx.principal, {
              quoteId: input.quoteId,
              allocations: input.allocations.map((line) => ({ receivingAccount: line.receivingAccount })),
            }),
          ),
        ),

      giveUp: merchantApiProcedure('p2p:write')
        .input(inlineSchema6)
        .mutation(async ({ ctx, input }) =>
          guard(async () =>
            requireBlockRfq().giveUp(ctx.principal, {
              quoteId: input.quoteId,
              receivingAccount: input.receivingAccount,
            }),
          ),
        ),
    }),

    disputes: router({
      open: mountRecord(
        P2P_DISPUTES_OPEN,
        async ({ ctx, input }) =>
          guard(async () => {
            const dispute = await p2p.openDispute({
              tradeId: input.tradeId,
              openedBy: ctx.principal.userId,
              reason: input.reason,
              ...(input.evidence ? { evidence: input.evidence } : {}),
            });
            if (!dispute.chatThreadId) {
              throw new P2pError('This trade has no chat thread to attach the dispute to', 'p2p.chat_thread_unset');
            }
            return {
              disputeId: dispute.id,
              tradeId: dispute.tradeId,
              chatThreadId: dispute.chatThreadId,
              deadlineAt: dispute.deadlineAt.toISOString(),
              ifNobodyRules: 'escalated_and_held' as const,
              ...moderationPublic,
            };
          }),
        p2pParts,
      ),

      appendEvidence: mountRecord(
        P2P_DISPUTES_APPEND_EVIDENCE,
        async ({ ctx, input }) =>
          guard(async () => {
            const dispute = await p2p.appendDisputeEvidence({
              tradeId: input.tradeId,
              actorId: ctx.principal.userId,
              evidence: input.evidence,
            });
            return {
              disputeId: dispute.id,
              tradeId: dispute.tradeId,
              evidence: evidenceVisibleTo(dispute, ctx.principal.userId).map(toEvidenceOut),
            };
          }),
        p2pParts,
      ),

      get: mountRecord(
        P2P_DISPUTES_GET,
        async ({ ctx, input }) =>
          guard(async () => {
            const trade = await p2p.getTrade(input.tradeId);
            const isParty = trade.buyerId === ctx.principal.userId || trade.sellerId === ctx.principal.userId;
            const moderator = isModerator(ctx.principal, moderatorUserIds);
            if (!isParty && !moderator) {
              throw unknownTrade(input.tradeId);
            }

            const d = moderator
              ? await p2p.getDisputeAsModerator(input.tradeId, ctx.principal.userId)
              : await p2p.getDispute(input.tradeId);

            return toDisputeOut(d, moderator ? null : ctx.principal.userId);
          }),
        p2pParts,
      ),

      list: mountRecord(
        P2P_DISPUTES_LIST,
        async ({ ctx, input }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            const page = await p2p.listDisputes({
              moderatorId: ctx.principal.userId,
              ...(input?.status ? { status: input.status } : {}),
              ...(input?.limit ? { limit: input.limit } : {}),
              ...(input?.cursor ? { cursor: input.cursor } : {}),
            });
            return { disputes: page.disputes.map((d) => toDisputeOut(d, null)), nextCursor: page.nextCursor };
          }),
        p2pParts,
      ),

      remarkCases: merchantApiProcedure('p2p:read')
        .input(inlineSchema7)
        .output(inlineSchema8)
        .query(async ({ ctx, input }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            return { cases: (await p2p.listRemarkCases(input.limit)).map(toRemarkCaseOut) };
          }),
        ),

      escalate: mountRecord(
        P2P_DISPUTES_ESCALATE,
        async ({ ctx, input }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            const row = await p2p.escalateOpenDispute({
              disputeId: input.disputeId,
              actorId: ctx.principal.userId,
              reason: input.reason,
              clientRequestId: input.clientRequestId,
            });
            return {
              disputeId: row.disputeId,
              tradeId: row.tradeId,
              escalatedAt: row.escalatedAt.toISOString(),
              escalations: row.escalations,
              deadlineAt: row.deadlineAt.toISOString(),
              actorId: row.actorId,
              reason: row.reason,
              replay: row.replay,
            };
          }),
        p2pParts,
      ),

      resolve: mountRecord(
        P2P_DISPUTES_RESOLVE,
        async ({ ctx, input }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            const note = input.notes ?? '';
            const onContract = (await p2p.getTrade(input.tradeId)).escrowKind === 'contract';
            if (onContract) await followDeal(ctx, input.tradeId);
            const needsApproval = onContract || disputeResolveRequiresApproval;
            const trade = await p2p.resolveDispute({
              tradeId: input.tradeId,
              moderatorId: ctx.principal.userId,
              resolution: input.resolution,
              ...(input.notes ? { notes: input.notes } : {}),
              fourEyes: needsApproval,
              ...(needsApproval
                ? {
                    consumeApproval: async (binding: { disputeId: string; winner: 'buyer' | 'seller'; note: string }) => {
                      const approvalId = input.approvalId?.trim() ?? '';
                      const operationId = input.operationId?.trim() ?? '';
                      if (!approvalId || !operationId) {
                        throw new P2pError(
                          'p2p.dispute_resolve_no_four_eyes — this ruling needs a second person and has no approval',
                          'p2p.dispute_resolve_no_four_eyes',
                        );
                      }
                      if (binding.note !== note) {
                        throw new P2pError(
                          'p2p.dispute_resolve_approval_mismatch — payload hash does not match the approved action',
                          'p2p.dispute_resolve_approval_mismatch',
                        );
                      }
                      try {
                        await consumeDisputeResolveApproval(approvals, {
                          approvalId,
                          operationId,
                          disputeId: binding.disputeId,
                          winner: binding.winner,
                          note: binding.note,
                        });
                      } catch (err) {
                        mapDisputeApprovalError(err);
                      }
                    },
                  }
                : {}),
            });

            if (merchants) {
              const loserId = input.resolution === 'release' ? trade.sellerId : trade.buyerId;
              const dispute = await p2p.getDispute(input.tradeId);
              await merchants.suspendIfStandingBrokenByDisputeLaw({
                userId: loserId,
                tradeId: input.tradeId,
                disputeId: dispute.id,
                actorId: ctx.principal.userId,
                actorScope: ctx.principal.scopes.includes('admin:compliance') ? 'admin:compliance' : 'p2p:read',
              });
            }

            return toTradeOut(trade);
          }),
        p2pParts,
      ),

      contractRuling: mountRecord(
        P2P_DISPUTES_CONTRACT_RULING,
        async ({ ctx, input }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            if ((await p2p.getTrade(input.tradeId)).escrowKind !== 'contract') return { tradeId: input.tradeId, contract: null };
            const { deal, reader, judge } = await followDeal(ctx, input.tradeId);
            const ruling = (await p2p.getDispute(input.tradeId)).resolution;
            const releaseToBuyer = ruling === 'release';
            return {
              tradeId: input.tradeId,
              contract: {
                dealId: deal.dealId,
                network: deal.chainId,
                judge,
                state: deal.state,
                ruling,
                signedBy: ruling !== null && deal.pendingRuling?.releaseToBuyer === releaseToBuyer ? deal.pendingRuling.judge : null,
                call:
                  ruling !== null && deal.state === 'disputed' ? await reader.ruling(ctx, { dealId: deal.dealId, releaseToBuyer }) : null,
              },
            };
          }),
        p2pParts,
      ),

      mine: merchantApiProcedure('p2p:read')
        .input(inlineSchema10)
        .output(inlineSchema11)
        .query(async ({ ctx, input }) =>
          guard(async () => {
            const page = await p2p.listMyDisputes({
              userId: ctx.principal.userId,
              ...(input?.status ? { status: input.status } : {}),
              ...(input?.limit ? { limit: input.limit } : {}),
              ...(input?.cursor ? { cursor: input.cursor } : {}),
            });
            return {
              disputes: page.disputes.map((row) => toDisputeOut(row, ctx.principal.userId)),
              nextCursor: page.nextCursor,
            };
          }),
        ),

      backlog: mountRecord(
        P2P_DISPUTES_BACKLOG,
        async ({ ctx }) =>
          guard(async () => {
            assertModerator(ctx.principal, moderatorUserIds);
            const backlog = await p2p.moderationBacklog();
            return { ...backlog, ...moderationPublic };
          }),
        p2pRefusal,
      ),
    }),

    ops: router({
      lateSettlements: mountRecord(
        P2P_OPS_LATE_SETTLEMENTS,
        async ({ input }) =>
          guard(async () => {
            const rows = await p2p.listLateSettlements(input?.limit);
            return {
              trades: rows.map((r) => ({
                tradeId: r.tradeId,
                status: r.status,
                resolution: r.resolution,
                resolutionReason: r.resolutionReason,
                resolvedAt: r.resolvedAt.toISOString(),
                ageSeconds: r.ageSeconds,
                lastSettleError: r.lastSettleError,
                lastSettleErrorAt: r.lastSettleErrorAt?.toISOString() ?? null,
              })),
            };
          }),
        p2pRefusal,
      ),

      offers: mountRecord(
        P2P_OPS_OFFERS,
        async ({ input }) =>
          guard(async () =>
            requireOpsReads().offers({
              status: input.status,
              ...(input.limit !== undefined ? { limit: input.limit } : {}),
              ...(input.cursor ? { cursor: input.cursor } : {}),
            }),
          ),
        p2pRefusal,
      ),

      trades: mountRecord(
        P2P_OPS_TRADES,
        async ({ input }) =>
          guard(async () =>
            requireOpsReads().trades({
              status: input.status,
              ...(input.limit !== undefined ? { limit: input.limit } : {}),
              ...(input.cursor ? { cursor: input.cursor } : {}),
            }),
          ),
        p2pRefusal,
      ),

      counts: mountRecord(P2P_OPS_COUNTS, async () => guard(async () => requireOpsReads().counts()), p2pRefusal),

      disputeRate24h: mountRecord(P2P_OPS_DISPUTE_RATE24H, async () => guard(async () => requireOpsReads().disputeRate24h()), p2pRefusal),
    }),

    data: router({
      export: merchantApiProcedure('p2p:read')
        .output(inlineSchema12)
        .query(async ({ ctx }) =>
          guard(async () => {
            const out = await requireErasure(erasure).exportFor(ctx.principal.userId);
            return { ...out, at: out.at.toISOString(), reputation: out.reputation ?? null };
          }),
        ),

      erase: merchantApiProcedure('p2p:write')
        .output(inlineSchema13)
        .mutation(async ({ ctx }) =>
          guard(async () => {
            const report = await requireErasure(erasure).eraseFor(ctx.principal.userId);
            return {
              userId: report.userId,
              at: report.at.toISOString(),
              erased: report.erased.map((l) => ({ category: l.category, rows: l.rows })),
              retained: report.retained.map((l) => ({ category: l.category, rows: l.rows, reason: l.reason ?? '' })),
            };
          }),
        ),
    }),
  });

  const signed = (ctx: Context): Context & { principal: Principal } => {
    if (!ctx.principal) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Not signed in' });
    return { ...ctx, principal: ctx.principal };
  };
  const userOf = (ctx: Context): string => signed(ctx).principal.userId;
  const operatorMfa = (ctx: Context): void => {
    try {
      requireMfa(signed(ctx).principal);
    } catch (err) {
      if (err instanceof AuthError && err.code === 'mfa.required') {
        throw new TRPCError({ code: 'UNAUTHORIZED', message: err.message, cause: err });
      }
      throw err;
    }
  };
  const setContact = async (
    ctx: Context,
    change: { peerId: string; idempotencyKey: string; kind: 'follow' | 'block'; present: boolean },
  ) => {
    await merchantApi(ctx);
    return p2p.setContact({ ownerId: userOf(ctx), ...change });
  };

  const fromRecords = mountRecords(
    P2P_PROCEDURES,
    {
      'p2p.health': () => ({
        ok: true,
        service: 'svc-p2p' as const,
        ...moderationPublic,
        offerLimitsConfigured,
        offerLimitsPosture: offerLimitsPostureValue,
        ...instrumentKeyHealth(options.instrumentKeyProvider),
      }),
      'p2p.fiat.list': () => enabledFiat().map((f) => ({ code: f.code, name: f.name, symbol: f.symbol, minorUnits: f.minorUnits })),
      'p2p.fees.schedule': () => ({ ...p2p.publishedFee(), chargedOn: 'release' as const, basis: 'released_amount' as const }),
      'p2p.access.eligibility': async ({ ctx }) => {
        const { checks } = await takeGate.eligibility(signed(ctx));
        return { checks: [...checks], canTake: checks.every((check) => check.state === 'met') };
      },
      'p2p.access.limits': async ({ ctx }) => {
        await merchantApi(ctx);
        const c = await p2p.buyerCancelCount(userOf(ctx));
        return {
          cancels: {
            used: c.used,
            cap: c.cap,
            windowHours: c.windowHours,
            nextDropAt: c.nextDropAt?.toISOString() ?? null,
            restrictedUntil: c.restrictedUntil?.toISOString() ?? null,
          },
        };
      },
      'p2p.limits.verification': async ({ ctx }) => {
        await merchantApi(ctx);
        return p2p.verificationAllowance({ buyerId: userOf(ctx), tier: ctx.principal?.tier });
      },
      'p2p.limits.securityChange': async ({ ctx }) => {
        await merchantApi(ctx);
        return p2p.securityChangeLock();
      },
      'p2p.contacts.list': async ({ ctx }) => {
        await merchantApi(ctx);
        return p2p.listContacts(userOf(ctx));
      },
      'p2p.contacts.follow': ({ ctx, input }) => setContact(ctx, { ...input, kind: 'follow', present: true }),
      'p2p.contacts.unfollow': ({ ctx, input }) => setContact(ctx, { ...input, kind: 'follow', present: false }),
      'p2p.contacts.block': ({ ctx, input }) => setContact(ctx, { ...input, kind: 'block', present: true }),
      'p2p.contacts.unblock': ({ ctx, input }) => setContact(ctx, { ...input, kind: 'block', present: false }),
      'p2p.chat.messages.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const viewer = signed(ctx).principal;
        const page = await p2p.listChatMessages({
          tradeId: input.tradeId,
          viewerId: viewer.userId,
          asModerator: isModerator(viewer, moderatorUserIds),
          cursor: input.cursor ?? null,
          limit: input.limit,
        });
        return {
          messages: page.messages.map((message) => ({
            id: message.id,
            tradeId: message.tradeId,
            senderId: message.senderId,
            clientId: message.clientId,
            text: message.text,
            createdAt: message.createdAt.toISOString(),
          })),
          nextCursor: page.nextCursor,
          unread: page.unread,
        };
      },
      'p2p.chat.messages.send': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const sender = signed(ctx).principal;
        const moderator = isModerator(sender, moderatorUserIds);
        if (!sender.scopes.includes('p2p:write')) {
          const disputeOpen = moderator && (await p2p.disputeOpen(input.tradeId));
          if (!disputeOpen) throw new TRPCError({ code: 'FORBIDDEN', message: 'Sending in a trade chat requires p2p:write.' });
        }
        const sent = await p2p.sendChatMessage({
          tradeId: input.tradeId,
          senderId: sender.userId,
          clientId: input.clientId,
          text: input.text,
          asModerator: moderator,
          ...(input.attachment !== undefined ? { attachment: input.attachment } : {}),
        });
        let notify: { delivered: boolean; code: 'p2p.chat_notify_delivered' | 'p2p.chat_notify_unwired' | 'p2p.chat_notify_failed' } = {
          delivered: false,
          code: 'p2p.chat_notify_unwired',
        };
        if (sent.created && chatNotify) {
          const trade = await p2p.getTrade(input.tradeId);
          const recipientIds = [trade.buyerId, trade.sellerId].filter((id) => id !== sender.userId);
          try {
            await chatNotify.messageSent({ tradeId: input.tradeId, messageId: sent.message.id, senderId: sender.userId, recipientIds });
            notify = { delivered: true, code: 'p2p.chat_notify_delivered' };
          } catch {
            notify = { delivered: false, code: 'p2p.chat_notify_failed' };
          }
        }
        return {
          id: sent.message.id,
          tradeId: sent.message.tradeId,
          senderId: sent.message.senderId,
          clientId: sent.message.clientId,
          text: sent.message.text,
          createdAt: sent.message.createdAt.toISOString(),
          created: sent.created,
          notify,
        };
      },
      'p2p.chat.unread': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const viewer = signed(ctx).principal;
        return {
          tradeId: input.tradeId,
          unread: await p2p.unreadChat({
            tradeId: input.tradeId,
            viewerId: viewer.userId,
            asModerator: isModerator(viewer, moderatorUserIds),
          }),
        };
      },
      'p2p.reviews.leave': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toReviewOut(
          await p2p.leaveOrderReview({
            tradeId: input.tradeId,
            authorId: requireUser(ctx),
            rating: input.rating,
            ...(input.comment === undefined ? {} : { comment: input.comment }),
            ...(input.explanation === undefined ? {} : { explanation: input.explanation }),
          }),
        );
      },
      'p2p.reviews.edit': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toReviewOut(
          await p2p.editOrderReview({
            tradeId: input.tradeId,
            authorId: requireUser(ctx),
            ...(input.rating === undefined ? {} : { rating: input.rating }),
            ...(input.comment === undefined ? {} : { comment: input.comment }),
            ...(input.explanation === undefined ? {} : { explanation: input.explanation }),
          }),
        );
      },
      'p2p.reviews.reply': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toReviewOut(await p2p.replyOrderReview({ tradeId: input.tradeId, subjectId: requireUser(ctx), text: input.text }));
      },
      'p2p.reviews.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const viewer = requireUser(ctx);
        await p2p.assertNotBlocked(viewer, input.userId);
        const page = await p2p.listOrderReviews({
          subjectId: input.userId,
          viewerId: viewer,
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor ? { cursor: input.cursor } : {}),
        });
        return { reviews: page.reviews.map((row) => toReviewOut(row, viewer)), nextCursor: page.nextCursor };
      },
      'p2p.reviews.forTrade': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const both = await p2p.orderReviewsForTrade({ tradeId: input.tradeId, viewerId: requireUser(ctx) });
        return { mine: both.mine && toReviewOut(both.mine), theirs: both.theirs && toReviewOut(both.theirs) };
      },
      'p2p.reviews.moderate': async ({ ctx, input }) => {
        await merchantApi(ctx);
        assertModerator(signed(ctx).principal, moderatorUserIds);
        return toReviewOut(await p2p.moderateOrderReview({ reviewId: input.reviewId, actorId: requireUser(ctx), reason: input.reason }));
      },
      'p2p.reputation.myAppeal': async ({ ctx }) => {
        await merchantApi(ctx);
        return p2p.myCompletionAppeal(requireUser(ctx));
      },
      'p2p.reputation.appeal': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.submitCompletionAppeal({ userId: requireUser(ctx), tradeId: input.tradeId, reason: input.reason });
      },
      'p2p.reputation.decideAppeal': async ({ ctx, input }) => {
        operatorMfa(ctx);
        return p2p.decideCompletionAppeal({
          appealId: input.appealId,
          actorId: requireUser(ctx),
          decision: input.decision,
          reason: input.reason,
        });
      },
      'p2p.merchants.presence': async ({ ctx }) => {
        await merchantApi(ctx);
        return presentPresence(await p2p.presence(requireUser(ctx)));
      },
      'p2p.merchants.setPresence': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentPresence(
          await p2p.setPresence(requireUser(ctx), {
            mode: input.mode,
            ...(input.timezone ? { timezone: input.timezone } : {}),
            ...(input.windows ? { windows: input.windows } : {}),
          }),
        );
      },
      'p2p.merchants.todos': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return {
          items: (await p2p.todos(requireUser(ctx), input.limit)).map((item) => ({
            ...item,
            amount: formatAmount(parseAmount(item.amount)),
            fiatAmount: formatAmount(parseAmount(item.fiatAmount)),
            deadlineAt: item.deadlineAt ? item.deadlineAt.toISOString() : null,
          })),
        };
      },
      'p2p.merchants.stats': async ({ ctx }) => {
        await merchantApi(ctx);
        return p2p.ownStats(requireUser(ctx));
      },
      'p2p.merchants.apiAccess': async ({ ctx }) => {
        const record = await requireMerchants().get(requireUser(ctx));
        return {
          eligible: record !== null && isActiveMerchant(record.status),
          credential: signed(ctx).principal.kid ? ('api_key' as const) : ('session' as const),
          merchantStatus: record?.status ?? null,
          keyPlane: 'identity' as const,
          rateLimitPlane: 'edge' as const,
          disputeResolution: 'interactive_human_only' as const,
        };
      },
      'p2p.merchants.advertiserTerms': async ({ ctx }) => {
        await merchantApi(ctx);
        const terms = await p2p.advertiserTermsState(requireUser(ctx));
        return { version: terms.version, acceptedAt: terms.acceptedAt?.toISOString() ?? null };
      },
      'p2p.merchants.acceptAdvertiserTerms': async ({ ctx, input }) => {
        if (signed(ctx).principal.kid) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Accepting the advertiser terms is interactive only.' });
        }
        const accepted = await p2p.acceptAdvertiserTerms(requireUser(ctx), input.version);
        return { version: accepted.version, acceptedAt: accepted.acceptedAt.toISOString() };
      },
      'p2p.merchants.postingEligibility': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const tier = signed(ctx).principal.tier;
        const decision = checkAccess({ module: 'p2p', plane: 'fiat', region: ctx.region, kycTier: asKycTier(tier) ?? 'none' });
        const regionMet = decision.allowed || decision.code === 'denied.kyc_required';
        const eligibility = await p2p.postingEligibility({
          userId: requireUser(ctx),
          tier,
          fiatCurrency: input.fiatCurrency,
          jurisdiction: {
            id: 'jurisdiction',
            state: regionMet ? 'met' : 'not_met',
            current: /^[A-Z]{2}$/.test(ctx.region) ? ctx.region : null,
            required: null,
            reason: regionMet ? 'region.allowed' : decision.code,
          },
        });
        return { fiatCurrency: input.fiatCurrency.toUpperCase(), ...eligibility };
      },
      'p2p.merchants.me': async ({ ctx }) => {
        await merchantApi(ctx);
        const record = await requireMerchants().get(requireUser(ctx));
        return record ? toMerchantOut(record) : null;
      },
      'p2p.merchants.offerLimits': async ({ ctx }) => {
        await merchantApi(ctx);
        return limitsOnWire(offerLimits);
      },
      'p2p.merchants.myOfferCeiling': async ({ ctx }) => {
        await merchantApi(ctx);
        const record = await requireMerchants().get(requireUser(ctx));
        return ceilingOnWire(record?.status ?? null, offerLimits);
      },
      'p2p.merchants.submitApplication': async ({ ctx }) => {
        await merchantApi(ctx);
        return toMerchantOut(await requireMerchants().apply(requireUser(ctx), 'p2p:write'));
      },
      'p2p.merchants.withdraw': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const userId = requireUser(ctx);
        return toMerchantOut(
          await requireMerchants().transition({
            userId,
            to: 'withdrawn',
            by: 'self',
            reason: input.reason,
            actorId: userId,
            actorScope: 'p2p:write',
          }),
        );
      },
      'p2p.merchants.decide': async ({ ctx, input }) => {
        operatorMfa(ctx);
        const actorId = requireUser(ctx);
        const confirmOperatorId = await consumeOperatorApproval(input, 'p2p.merchants_decide', {
          userId: input.userId,
          to: input.to,
          reason: input.reason,
        });
        return {
          ...toMerchantOut(
            await requireMerchants().transition({
              userId: input.userId,
              to: input.to,
              by: 'operator',
              reason: input.reason,
              actorId,
              actorScope: 'admin:compliance',
            }),
          ),
          confirmOperatorId,
        };
      },
      'p2p.merchants.history': async ({ input }) =>
        (await requireMerchants().history(input.userId, input.limit)).map((e: MerchantEvent) => ({
          seq: e.seq,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          reason: e.reason,
          actorId: e.actorId,
          actorScope: e.actorScope,
          createdAt: e.createdAt.toISOString(),
        })),
      'p2p.reputation.get': async ({ ctx, input }) => {
        await merchantApi(ctx);
        await p2p.assertNotBlocked(requireUser(ctx), input.userId);
        const r = await p2p.reputationOf(input.userId);
        const record = merchants ? await merchants.get(input.userId) : null;
        const rates = await p2p.completionRatesOf(input.userId);
        const reputationDoor = {
          ...reputationOnPublicDoor(r, programmeVouch(record?.status, Boolean(merchants))),
          completionRate30d: rates.completionRate30d,
          completionRateTotal: rates.completionRateTotal,
          completionDefinition: COMPLETION_DEFINITION,
        };
        const trades30d = await p2p.tradesInWindow(input.userId);
        const { avgPaySecs } = await p2p.payTimingOf(input.userId);
        const rating = await p2p.reviewRating(input.userId);
        const door = { ...reputationDoor, avgPaySecs, rating, verification: null as { level: string } | null };
        if (!publicProfile) {
          return {
            ...door,
            handle: null,
            memberSince: null,
            profile: { status: 'unwired' as const, code: 'p2p.public_profile_unwired' as const },
            trades30d,
          };
        }
        const found = await publicProfile.lookup(input.userId);
        if (!found && r.tradesTotal === 0) throw new P2pError('p2p.user_not_found', 'p2p.user_not_found');
        if (!found) {
          return {
            ...door,
            handle: null,
            memberSince: null,
            profile: { status: 'absent' as const, code: 'p2p.public_profile_absent' as const },
            trades30d,
          };
        }
        return {
          ...door,
          verification: found.verificationLevel ? { level: found.verificationLevel } : null,
          handle: found.handle,
          memberSince: found.memberSince,
          profile: { status: 'found' as const, code: 'p2p.public_profile_found' as const },
          trades30d,
        };
      },
      'p2p.offers.create': async ({ ctx, input }) => {
        await merchantApi(ctx);
        if (options.instrumentKeyProvider !== 'local-test') refuseLiveOffersUntilOwnerKms();
        return presentOffer(
          await p2p.createOffer({
            makerId: userOf(ctx),
            side: input.side,
            asset: input.asset,
            fiatCurrency: input.fiatCurrency,
            priceType: input.priceType,
            price: parseAmount(input.price),
            minAmt: parseAmount(input.minAmount),
            maxAmt: parseAmount(input.maxAmount),
            ...(input.totalAmount === undefined ? {} : { totalAmt: parseAmount(input.totalAmount) }),
            methods: input.methods,
            ...(input.terms === undefined ? {} : { terms: input.terms }),
            ...(input.offerId === undefined ? {} : { offerId: input.offerId }),
            ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
            makerTier: signed(ctx).principal.tier,
            ...(input.acceptsNonInstant === undefined ? {} : { acceptsNonInstant: input.acceptsNonInstant }),
            ...(input.advertiserTermsVersion === undefined ? {} : { advertiserTermsVersion: input.advertiserTermsVersion }),
            ...(input.releaseWindowSeconds === undefined ? {} : { releaseWindowSeconds: input.releaseWindowSeconds }),
            ...(input.takerRequirements === undefined ? {} : { takerRequirements: input.takerRequirements }),
            ...(input.autoReply === undefined ? {} : { autoReply: input.autoReply }),
          }),
        );
      },
      'p2p.offers.sellBalance': async ({ ctx, input }) => {
        await merchantApi(ctx);
        if (ctx.principal?.kid) throw new TRPCError({ code: 'FORBIDDEN', message: 'Your free balance is read signed in only.' });
        return { asset: input.asset, available: formatAmount(await p2p.sellBalance(requireUser(ctx), input.asset)) };
      },
      'p2p.offers.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (await presentBoard(userOf(ctx), input, false)).offers;
      },
      'p2p.offers.page': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentBoard(userOf(ctx), input, true);
      },
      'p2p.offers.get': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(await p2p.getOffer(input.offerId, userOf(ctx), input.shareToken));
      },
      'p2p.offers.mine': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffers(await p2p.listOwnOffers(userOf(ctx), input.status, input.limit));
      },
      'p2p.offers.editQuota': async ({ ctx }) => {
        await merchantApi(ctx);
        const quota = await p2p.offerEditQuota(userOf(ctx));
        return { ...quota, resetsAt: quota.resetsAt.toISOString() };
      },
      'p2p.offers.relist': async ({ ctx, input }) => {
        await merchantApi(ctx);
        if (options.instrumentKeyProvider !== 'local-test') refuseLiveOffersUntilOwnerKms();
        return presentOffer(await p2p.relistOffer({ offerId: input.offerId, makerId: userOf(ctx), makerTier: signed(ctx).principal.tier }));
      },
      'p2p.offers.bulk': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.bulkOffers({
          makerId: userOf(ctx),
          action: input.action,
          ...(input.offerIds ? { offerIds: input.offerIds } : {}),
          ...(input.all ? { all: true } : {}),
          idempotencyKey: input.idempotencyKey,
        });
      },
      'p2p.offers.setVisibility': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(await p2p.setOfferVisibility(input.offerId, userOf(ctx), input.visibility));
      },
      'p2p.offers.shareLinks.create': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toShareLinkOut(
          await p2p.createShareLink({
            linkId: input.linkId,
            offerId: input.offerId,
            makerId: userOf(ctx),
            ...(input.seconds === undefined ? {} : { seconds: input.seconds }),
          }),
        );
      },
      'p2p.offers.shareLinks.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (await p2p.listShareLinks(input.offerId, userOf(ctx))).map(toShareLinkOut);
      },
      'p2p.offers.shareLinks.revoke': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toShareLinkOut(await p2p.revokeShareLink(input.linkId, userOf(ctx)));
      },
      'p2p.offers.close': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(await p2p.closeOffer(input.offerId, userOf(ctx)));
      },
      'p2p.offers.pause': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(await p2p.pauseOffer(input.offerId, userOf(ctx)));
      },
      'p2p.offers.resume': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(await p2p.resumeOffer(input.offerId, userOf(ctx)));
      },
      'p2p.offers.update': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return presentOffer(
          await p2p.updateOffer({
            offerId: input.offerId,
            makerId: userOf(ctx),
            idempotencyKey: input.idempotencyKey,
            ...(input.price !== undefined ? { price: parseAmount(input.price) } : {}),
            ...(input.minAmount !== undefined ? { minAmt: parseAmount(input.minAmount) } : {}),
            ...(input.maxAmount !== undefined ? { maxAmt: parseAmount(input.maxAmount) } : {}),
            ...(input.totalAmount !== undefined ? { totalAmt: parseAmount(input.totalAmount) } : {}),
            ...(input.methods !== undefined ? { methods: input.methods } : {}),
            ...(input.terms !== undefined ? { terms: input.terms } : {}),
          }),
        );
      },
      'p2p.trades.stepUpWindow': async ({ ctx }) => {
        await merchantApi(ctx);
        const { confirmedUntil } = await takeStepUp.window(stepUpCaller(signed(ctx).principal));
        return { confirmedUntil: confirmedUntil?.toISOString() ?? null };
      },
      'p2p.trades.releaseStepUpWindow': async ({ ctx }) => {
        await merchantApi(ctx);
        const { confirmedUntil } = await releaseStepUp.window(stepUpCaller(signed(ctx).principal));
        return { confirmedUntil: confirmedUntil?.toISOString() ?? null };
      },
      'p2p.trades.take': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const caller = signed(ctx);
        const { principal } = caller;
        await takeGate.assertCanTake(caller);
        let contract: { chainId: number; token: string; decimals: number; buyerWallet: string; escrow: string; judge: string } | undefined;
        if (input.escrowKind === 'contract') {
          if (!input.buyerWallet) {
            throw new P2pError(
              'A contract escrow pays your own wallet: connect it and send its address',
              'p2p.contract_escrow_unavailable',
            );
          }
          const offer = await p2p.getOffer(input.offerId, principal.userId, input.shareToken);
          const terms = await contractTermsFor(contractEscrow, caller, offer.asset);
          contract = { ...terms, buyerWallet: input.buyerWallet };
        } else {
          p2p.assertLedgerEscrowOffered();
        }
        await takeStepUp.assertConfirmed(
          stepUpCaller(principal),
          {
            tradeId: input.tradeId,
            offerId: input.offerId,
            amount: input.amount,
            method: input.method,
            ...(input.quoteId ? { quoteId: input.quoteId } : {}),
          },
          input.stepUpApprovalId,
        );
        return toTradeOut(
          await p2p.takeOffer({
            offerId: input.offerId,
            takerId: principal.userId,
            amount: parseAmount(input.amount),
            tradeId: input.tradeId,
            method: input.method,
            ...(input.quoteId ? { quoteId: input.quoteId } : {}),
            ...(principal.tier === undefined ? {} : { tier: principal.tier }),
            ...(input.shareToken ? { shareToken: input.shareToken } : {}),
            ...(contract ? { contract } : {}),
          }),
        );
      },
      'p2p.trades.contractEscrow': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return {
          ...(await contractEscrowOffer(contractEscrow, signed(ctx), input.asset)),
          ledgerEscrow: p2p.ledgerEscrowOffered
            ? { available: true as const, blocker: null }
            : { available: false, blocker: 'p2p.ledger_escrow_off' as const },
        };
      },
      'p2p.trades.attachContractDeal': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const caller = signed(ctx);
        const me = caller.principal.userId;
        const current = await p2p.getTrade(input.tradeId);
        if (current.buyerId !== me && current.sellerId !== me) throw unknownTrade(input.tradeId);
        if (!contractEscrow.reader)
          throw new P2pError('svc-protocol is not connected (PROTOCOL_URL is unset)', 'p2p.contract_escrow_unavailable');
        const deal = await contractEscrow.reader.deal(caller, input.dealId);
        return toTradeOut(await p2p.attachContractDeal({ tradeId: input.tradeId, actorId: me, deal }));
      },
      'p2p.trades.syncContractDeal': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const caller = signed(ctx);
        const me = caller.principal.userId;
        const current = await p2p.getTrade(input.tradeId);
        if (current.buyerId !== me && current.sellerId !== me) throw unknownTrade(input.tradeId);
        const dealId = current.contract?.dealId;
        if (!dealId) throw new P2pError('This order is not held by a contract deal yet', 'p2p.escrow_deal_mismatch');
        if (!contractEscrow.reader)
          throw new P2pError('svc-protocol is not connected (PROTOCOL_URL is unset)', 'p2p.contract_escrow_unavailable');
        const deal = await contractEscrow.reader.deal(caller, dealId);
        return toTradeOut(await p2p.syncContractDeal({ tradeId: input.tradeId, by: { party: me }, deal }));
      },
      'p2p.trades.markFiatSent': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toTradeOut(await p2p.markFiatSent(input.tradeId, userOf(ctx)));
      },
      'p2p.trades.confirmReceived': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const current = await p2p.getTrade(input.tradeId);
        if (current.buyerId !== principal.userId && current.sellerId !== principal.userId) throw unknownTrade(input.tradeId);
        const seller = current.sellerId === principal.userId;
        if (seller && current.status === 'released' && current.resolution === 'released') return toTradeOut(current);
        if (seller && (current.status === 'created' || current.status === 'escrowed' || current.status === 'fiat_sent')) {
          await releaseStepUp.assertConfirmed(stepUpCaller(principal), input.tradeId, input.stepUpApprovalId);
        }
        return toTradeOut(await p2p.confirmFiatReceived(input.tradeId, principal.userId));
      },
      'p2p.trades.remind': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toReminderOut(await p2p.remindSeller(input.tradeId, userOf(ctx)));
      },
      'p2p.trades.reportSensitiveRemark': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toRemarkCaseOut(
          await p2p.reportSensitiveRemark({ caseId: input.caseId, tradeId: input.tradeId, reporterId: userOf(ctx), remark: input.remark }),
        );
      },
      'p2p.trades.remarkCase': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { mine, againstMe } = await p2p.remarkCasesOn(input.tradeId, userOf(ctx));
        return {
          mine: mine ? toRemarkCaseOut(mine) : null,
          againstMe: againstMe ? { caseId: againstMe.caseId, openedAt: againstMe.openedAt.toISOString() } : null,
        };
      },
      'p2p.trades.reportMismatch': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toMismatchOut(
          await p2p.reportMismatch(input.tradeId, userOf(ctx), { kind: input.kind, amountReceived: parseAmount(input.amountReceived) }),
        );
      },
      'p2p.trades.validatePayment': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const current = await p2p.getTrade(input.tradeId);
        if (current.buyerId !== principal.userId && current.sellerId !== principal.userId) throw unknownTrade(input.tradeId);
        if (
          current.sellerId === principal.userId &&
          (current.status === 'created' || current.status === 'escrowed' || current.status === 'fiat_sent') &&
          p2p.paymentValidationBlocker(current) === null
        ) {
          await releaseStepUp.assertConfirmed(stepUpCaller(principal), input.tradeId, input.stepUpApprovalId);
        }
        const result = await p2p.validatePayment(input.tradeId, principal.userId);
        return { outcome: result.outcome, trade: toTradeOut(result.trade) };
      },
      'p2p.trades.cancel': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return toTradeOut(await p2p.cancelTrade(input.tradeId, userOf(ctx), input.reason ?? 'cancelled', input.reasonCode));
      },
      'p2p.trades.requestCancel': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.requestCancel(input.tradeId, userOf(ctx));
      },
      'p2p.trades.get': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const me = userOf(ctx);
        const trade = await p2p.getTrade(input.tradeId);
        if (trade.buyerId !== me && trade.sellerId !== me) throw unknownTrade(input.tradeId);
        const [reminders, mismatch] = await Promise.all([p2p.reminderState(trade), p2p.mismatchReport(trade.id)]);
        return {
          ...toTradeOut(trade),
          terms: trade.termsSnapshot,
          displayStatus: displayStatus(trade),
          feeBps: trade.feeBps,
          ...releaseSplit(trade),
          settlement: trade.settlement,
          releasePreview: releasePreview(trade),
          escrowHeld: trade.escrowKind === 'contract' ? '0' : escrowHeld(trade),
          reminders: toReminderOut(reminders),
          mismatch: mismatch ? toMismatchOut(mismatch) : null,
          paymentValidation: { blocker: p2p.paymentValidationBlocker(trade) },
          cancelReason: cancelReasonOf(trade),
        };
      },
      'p2p.trades.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (await p2p.listTrades(userOf(ctx), input?.limit)).map(toTradeOut);
      },
      'p2p.trades.page': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { limit, cursor, ...filter } = input;
        const out = await p2p.pageTrades({ userId: userOf(ctx), limit, cursor, filter });
        return {
          trades: out.trades.map((t) => ({ ...toTradeOut(t), tab: tabOf(t.status), displayStatus: displayStatus(t) })),
          nextCursor: out.nextCursor,
          counts: out.counts,
        };
      },
      'p2p.trades.quote': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const quoted = await p2p.quoteTake({
          offerId: input.offerId,
          takerId: principal.userId,
          method: input.method,
          ...takeAmountOf(input),
          ...(principal.tier === undefined ? {} : { tier: principal.tier }),
          ...(input.shareToken ? { shareToken: input.shareToken } : {}),
        });
        return {
          amount: formatAmount(quoted.amount),
          price: formatAmount(quoted.price),
          fiatAmount: formatAmount(quoted.fiatAmount),
          feeBps: quoted.feeBps,
          fee: formatAmount(quoted.fee),
          netAmount: formatAmount(quoted.netAmount),
          reservationExpiresAt: quoted.reservationExpiresAt.toISOString(),
        };
      },
      'p2p.trades.lockQuote': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const locked = await p2p.lockQuote({
          quoteId: input.quoteId,
          offerId: input.offerId,
          takerId: principal.userId,
          method: input.method,
          ...takeAmountOf(input),
          ...(principal.tier === undefined ? {} : { tier: principal.tier }),
          ...(input.shareToken ? { shareToken: input.shareToken } : {}),
        });
        return {
          quoteId: locked.quoteId,
          amount: formatAmount(locked.amount),
          price: formatAmount(locked.price),
          fiatAmount: formatAmount(locked.fiatAmount),
          feeBps: locked.feeBps,
          fee: formatAmount(locked.fee),
          netAmount: formatAmount(locked.netAmount),
          expiresAt: locked.expiresAt.toISOString(),
          expiresInMs: locked.expiresInMs,
        };
      },
      'p2p.trades.export': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.exportTrades({ userId: userOf(ctx), from: input.from, to: input.to, format: input.format });
      },
      'p2p.trades.receipt': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.tradeReceipt({ userId: userOf(ctx), tradeId: input.tradeId });
      },
      'p2p.trades.paymentInstrument': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const view = await instruments.revealForTrade({
          tradeId: input.tradeId,
          viewerId: principal.userId,
          isModerator: isModerator(principal, moderatorUserIds),
        });
        return {
          tradeId: view.tradeId,
          methodId: view.methodId,
          country: view.country,
          fiatCurrency: view.fiatCurrency,
          label: view.label,
          details: { ...view.details },
          fields: view.fields.map((field) => ({ key: field.key, label: field.label })),
          attachedAt: view.attachedAt.toISOString(),
          payeeChange: view.payeeChange && { kind: view.payeeChange.kind },
        };
      },
      'p2p.instruments.methods.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (
          await instruments.listMethodSchemas({
            ...(input?.country ? { country: input.country } : {}),
            ...(input?.methodId ? { methodId: input.methodId } : {}),
            limit: input?.limit,
          })
        ).map((s) => ({ ...s, fields: [...s.fields] }));
      },
      'p2p.instruments.methods.register': async ({ ctx, input }) => {
        operatorMfa(ctx);
        void requireUser(ctx);
        const confirmOperatorId = await consumeOperatorApproval(input, 'p2p.method_register', {
          methodId: input.methodId,
          country: input.country,
          label: input.label,
          fields: JSON.stringify(parseFieldSpecs(input.fields)),
          enabled: input.enabled === undefined ? 'preserve-or-default' : input.enabled ? 'true' : 'false',
          ...(input.settlement === undefined ? {} : { settlement: JSON.stringify(input.settlement) }),
          ...(input.noteRules === undefined ? {} : { noteRules: JSON.stringify(input.noteRules) }),
          ...(input.cashRules === undefined ? {} : { cashRules: JSON.stringify(input.cashRules) }),
        });
        const schema = await instruments.registerMethodSchema({
          methodId: input.methodId,
          country: input.country,
          label: input.label,
          fields: input.fields,
          ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
          ...(input.settlement === undefined ? {} : { settlement: input.settlement }),
          ...(input.noteRules === undefined ? {} : { noteRules: input.noteRules }),
          ...(input.cashRules === undefined ? {} : { cashRules: input.cashRules }),
        });
        return { ...schema, fields: [...schema.fields], confirmOperatorId };
      },
      'p2p.instruments.methods.setEnabled': async ({ ctx, input }) => {
        operatorMfa(ctx);
        void requireUser(ctx);
        if (!input.enabled && !input.reason) {
          throw new InstrumentError('Retiring a payment method needs a reason', 'p2p.delist_reason_required');
        }
        if (input.enabled && input.reason) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'A payment method switched on has no retirement reason' });
        }
        const reason = input.enabled ? undefined : input.reason;
        const confirmOperatorId = await consumeOperatorApproval(input, 'p2p.method_set_enabled', {
          methodId: input.methodId,
          country: input.country,
          enabled: input.enabled ? 'true' : 'false',
          ...(reason ? { reason } : {}),
        });
        const schema = await instruments.setMethodSchemaEnabled(input.methodId, input.country, input.enabled, reason);
        return { ...schema, fields: [...schema.fields], confirmOperatorId };
      },
      'p2p.instruments.create': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        if (options.instrumentKeyProvider !== 'local-test') refuseLiveOffersUntilOwnerKms();
        await instrumentStepUp.assertConfirmed(stepUpCaller(principal), {
          instrumentId: input.instrumentId,
          change: 'create',
          details: input.details,
          approvalId: input.stepUpApprovalId,
        });
        return toHeaderOut(
          await instruments.createInstrument({
            instrumentId: input.instrumentId,
            ownerId: principal.userId,
            methodId: input.methodId,
            country: input.country,
            fiatCurrency: input.fiatCurrency,
            ...(input.label === undefined ? {} : { label: input.label }),
            details: input.details,
          }),
        );
      },
      'p2p.instruments.update': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        if (input.details !== undefined && options.instrumentKeyProvider !== 'local-test') refuseLiveOffersUntilOwnerKms();
        await instrumentStepUp.assertConfirmed(stepUpCaller(principal), {
          instrumentId: input.instrumentId,
          change: 'update',
          details: input.details,
          approvalId: input.stepUpApprovalId,
        });
        return toHeaderOut(
          await instruments.updateInstrument({
            instrumentId: input.instrumentId,
            ownerId: principal.userId,
            ...(input.label === undefined ? {} : { label: input.label }),
            ...(input.details === undefined ? {} : { details: input.details }),
          }),
        );
      },
      'p2p.instruments.removalImpact': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return p2p.methodRemovalImpact(input.instrumentId, userOf(ctx));
      },
      'p2p.instruments.remove': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const { principal } = signed(ctx);
        const pauseOfferIds = input.pauseOfferIds ?? [];
        await p2p.assertRemovalConfirmed(input.instrumentId, principal.userId, pauseOfferIds);
        await instrumentStepUp.assertConfirmed(stepUpCaller(principal), {
          instrumentId: input.instrumentId,
          change: 'remove',
          details: undefined,
          approvalId: input.stepUpApprovalId,
        });
        return toHeaderOut(await p2p.removeMethod({ instrumentId: input.instrumentId, ownerId: principal.userId, pauseOfferIds }));
      },
      'p2p.instruments.list': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (await instruments.listInstruments(userOf(ctx), input?.includeRemoved === true, input?.limit)).map(toHeaderOut);
      },
      'p2p.instruments.reveal': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const revealed = await instruments.revealOwn({ instrumentId: input.instrumentId, viewerId: userOf(ctx) });
        return { ...toHeaderOut(revealed), details: { ...revealed.details } };
      },
      'p2p.instruments.revealMasked': async ({ ctx, input }) => {
        await merchantApi(ctx);
        const revealed = await instruments.revealOwnMasked({ instrumentId: input.instrumentId, viewerId: userOf(ctx) });
        return { ...toHeaderOut(revealed), details: { ...revealed.details } };
      },
      'p2p.instruments.accessLog': async ({ ctx, input }) => {
        await merchantApi(ctx);
        return (await instruments.accessLogFor(userOf(ctx), input?.limit)).map((e) => ({
          id: e.id,
          instrumentId: e.instrumentId,
          viewerId: e.viewerId,
          viewerRole: e.viewerRole,
          tradeId: e.tradeId,
          outcome: e.outcome,
          denyReason: e.denyReason,
          at: e.at.toISOString(),
        }));
      },
    },
    p2pParts,
  );

  return mergeRouters(fromRecords, handWritten);
}

export type P2pRouter = ReturnType<typeof createP2pRouter>;

function requireErasure(erasure: P2pErasure | undefined): P2pErasure {
  if (!erasure) {
    throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'P2P export and erasure are not wired in this deployment' });
  }
  return erasure;
}

function toOfferOut(
  offer: Awaited<ReturnType<P2pService['getOffer']>>,
  tradesCompleted: number,
  settlements: ReadonlyMap<string, MethodSettlement>,
): OfferOut {
  const nonInstantMethods: OfferOut['nonInstantMethods'] = [];
  for (const id of new Set(offer.methods.map(methodIdFromOfferEntry))) {
    const settlement = id === null ? undefined : settlements.get(id);
    if (id !== null && settlement && !settlement.instant) nonInstantMethods.push({ methodId: id, windowSeconds: settlement.windowSeconds });
  }
  return {
    id: offer.id,
    makerId: offer.makerId,
    side: offer.side,
    asset: offer.asset,
    fiatCurrency: offer.fiatCurrency,
    priceType: offer.priceType,
    price: formatAmount(offer.price),
    minAmount: formatAmount(offer.minAmt),
    maxAmount: formatAmount(offer.maxAmt),
    remainingAmount: formatAmount(offer.remainingAmt),
    totalAmount: formatAmount(offer.totalAmt),
    filledAmount: formatAmount(subAmount(offer.totalAmt, offer.remainingAmt)),
    tradesCompleted,
    methods: offer.methods,
    nonInstantMethods,
    acceptsNonInstant: offer.acceptsNonInstant,
    releaseWindowSeconds: offer.releaseWindowSeconds ?? null,
    takerRequirements: offer.takerRequirements ?? null,
    autoReply: offer.autoReply ?? '',
    terms: offer.terms,
    status: offer.status,
    pauseReason: offer.pauseReason ?? null,
    closeReason: offer.closeReason ?? null,
    visibility: offer.visibility ?? 'public',
    statusSince: offer.statusSince.toISOString(),
    relistedFrom: offer.relistedFrom ?? null,
    ...(offer.relistedAs === undefined ? {} : { relistedAs: offer.relistedAs }),
    createdAt: offer.createdAt.toISOString(),
  };
}

function subAmount(total: bigint, remaining: bigint): bigint {
  return total - remaining;
}

function toEvidenceOut(entry: DisputeRecord['evidence'][number]): z.infer<typeof evidenceOutput> {
  return {
    seq: entry.seq,
    submittedBy: entry.submittedBy,
    submittedAt: entry.submittedAt?.toISOString() ?? null,
    item: jsonValueSchema.parse(entry.item),
  };
}

function toDisputeOut(d: DisputeRecord, viewerId: string | null): z.infer<typeof disputeOutput> {
  const evidence = viewerId === null ? d.evidence : evidenceVisibleTo(d, viewerId);
  return {
    id: d.id,
    tradeId: d.tradeId,
    openedBy: d.openedBy,
    openedVia: d.openedVia,
    reason: d.reason,
    chatThreadId: d.chatThreadId,
    status: d.status,
    moderatorId: d.moderatorId,
    resolution: d.resolution,
    resolutionNotes: d.resolutionNotes,
    deadlineAt: d.deadlineAt.toISOString(),
    openedAt: d.openedAt.toISOString(),
    resolvedAt: d.resolvedAt?.toISOString() ?? null,
    evidence: evidence.map(toEvidenceOut),
    overdue: d.status === 'open' && d.deadlineAt.getTime() <= Date.now(),
    escalatedAt: d.escalatedAt?.toISOString() ?? null,
    escalations: d.escalations,
    escalatedBy: d.escalatedBy ?? null,
    escalationReason: d.escalationReason ?? null,
    fourEyes: d.fourEyes ?? null,
    lastSeenByModeratorAt: d.lastSeenByModeratorAt?.toISOString() ?? null,
  };
}

function escrowHeld(trade: { status: string; resolution: string | null; settledAt: Date | null; amount: Amount }): string | null {
  if (trade.resolution === 'voided') return '0';
  if (trade.status === 'created') return null;
  if (trade.resolution === null || trade.settledAt === null) return formatAmount(trade.amount);
  return '0';
}

function toMismatchOut(report: MismatchReport): z.infer<typeof P2P_TRADE_MISMATCH> {
  return {
    kind: report.kind,
    amountReceived: formatAmount(report.amountReceived),
    expected: formatAmount(report.expected),
    classification: report.classification,
    toleranceBps: report.toleranceBps,
    reportedAt: report.reportedAt.toISOString(),
  };
}

function toReminderOut(state: ReminderState): z.infer<typeof P2P_TRADE_REMINDERS> {
  return {
    count: state.count,
    lastAt: state.lastAt?.toISOString() ?? null,
    nextAt: state.nextAt?.toISOString() ?? null,
    max: state.max,
  };
}

function releasePreview(trade: { status: string; amount: Amount; feeBps: number }): { fee: string; netAmount: string } | null {
  if (trade.status !== 'escrowed' && trade.status !== 'fiat_sent') return null;
  const split = releaseSplit({ resolution: 'released', amount: trade.amount, feeBps: trade.feeBps });
  return split.fee !== null && split.netAmount !== null ? { fee: split.fee, netAmount: split.netAmount } : null;
}

function releaseSplit(trade: { resolution: string | null; amount: Amount; feeBps: number }): {
  fee: string | null;
  netAmount: string | null;
} {
  if (trade.resolution !== 'released') return { fee: null, netAmount: null };
  const fee = mulBps(trade.amount, trade.feeBps);
  const net = sub(trade.amount, fee);
  return net > 0n ? { fee: formatAmount(fee), netAmount: formatAmount(net) } : { fee: null, netAmount: null };
}

function toTradeOut(trade: Awaited<ReturnType<P2pService['getTrade']>>): TradeOut {
  return {
    id: trade.id,
    offerId: trade.offerId,
    sharedFrom: trade.sharedFrom === true,
    releaseWindowSeconds: trade.releaseWindowSeconds ?? null,
    sellerId: trade.sellerId,
    buyerId: trade.buyerId,
    asset: trade.asset,
    amount: formatAmount(trade.amount),
    fiatCurrency: trade.fiatCurrency,
    fiatAmount: formatAmount(trade.fiatAmount),
    price: formatAmount(trade.price),
    method: trade.method,
    status: trade.status,
    resolution: trade.resolution,
    deadlineAt: trade.deadlineAt?.toISOString() ?? null,
    createdAt: trade.createdAt.toISOString(),
    escrowedAt: trade.escrowedAt?.toISOString() ?? null,
    resolvedAt: trade.resolvedAt?.toISOString() ?? null,
    settledAt: trade.settledAt?.toISOString() ?? null,
    escrowKind: trade.escrowKind ?? 'ledger',
    contract: trade.contract ?? null,
  };
}
