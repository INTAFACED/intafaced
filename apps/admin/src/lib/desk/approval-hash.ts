import { createHash } from 'node:crypto';
import { CONSOLE_MODE_TARGET_ID, CONSOLE_MODE_TARGET_SERVICE, consoleModeApprovalFields } from '@intafaced/contracts/ops-console-mode';
import { OPS_ALERT_ACCEPT_ACTION, opsAlertAcceptFields } from '@intafaced/contracts/ops-reconciliation-alerts';
import {
  OPS_LEDGER_REVERSE_ACTION,
  OPS_LEDGER_REVERSE_TARGET_SERVICE,
  opsReversalApprovalFields,
  opsReversalTargetId,
} from '@intafaced/contracts/ops-ledger-reversals';
import {
  OPS_CAPITAL_TARGET_SERVICE,
  OPS_CAPITAL_THRESHOLD_ACTION,
  opsCapitalThresholdFields,
  opsCapitalThresholdTargetId,
} from '@intafaced/contracts/ops-capital';
import { marketTargetId, poolTargetId } from '@intafaced/contracts/protocol-ops';
import {
  STAFF_HOLD_TARGET_SERVICE,
  normaliseStaffHoldAmount,
  staffHoldConfirmFields,
  staffHoldReleaseFields,
  staffHoldTargetId,
} from '@intafaced/contracts/ops-staff-holds';
import { normaliseCostAmount } from '@/lib/venue-economics';
import { APPROVAL_POLICY_SET_ACTION_TYPE, approvalPolicySetPayloadFields } from '@intafaced/contracts/action-approval-policy';
import { staffChangeApprovalSubject, staffChangePayloadText } from '@intafaced/contracts/identity-staff';
import type { DeskRequest } from './approval-packet';

function staffInviteSubject(request: Extract<DeskRequest, { kind: 'identity.staff.invite' }>) {
  return staffChangeApprovalSubject('identity.staff.invite', {
    requestId: request.requestId,
    email: request.email,
    displayName: request.displayName,
    roleIds: [],
  });
}

const WAVE_RELEASE_TARGET = 'waitlist.wave.release';
const DEPOSIT_ADDRESS_UNFREEZE = 'pay.deposit_address_unfreeze';
const GOVERNANCE_SETTINGS_SET = 'token.governance.settings.set';
const GOVERNANCE_ROLE_SET = 'token.governance.role.set';
const LAUNCH_ISSUER_SET = 'token.launch.issuer.set';
const LAUNCH_EVENT_CREATE = 'token.launch.event.create';
const LAUNCH_EVENT_MOVE = 'token.launch.event.move';
const KYC_DOCUMENT_GET = 'kyc.doc.get';
const KYC_SELFIE_DECIDE = 'kyc.selfie.decide';
const KYC_APPROVE = 'kyc.approve';

function shaBank(actionType: string, fields: Record<string, string>): string {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(fields).sort()) sorted[key] = fields[key]!;
  return `sha256:${createHash('sha256')
    .update(JSON.stringify({ actionType, fields: sorted }))
    .digest('hex')}`;
}

function sha(actionType: string, fields: Record<string, string>): string {
  return `sha256:${createHash('sha256')
    .update(JSON.stringify({ actionType, ...fields }))
    .digest('hex')}`;
}

function shaIdentity(targetId: string, fields: Record<string, string>): string {
  return `sha256:${createHash('sha256')
    .update(JSON.stringify({ targetId, ...fields }))
    .digest('hex')}`;
}

export function payloadHashFor(request: DeskRequest): string {
  switch (request.kind) {
    case 'edge.kill':
      return sha('edge.kill', { module: request.module, disabled: request.disabled ? 'true' : 'false', reason: request.reason });
    case 'ledger.freeze':
      return sha('ledger.freeze', { reason: request.reason });
    case 'ledger.unfreeze':
      return sha('ledger.unfreeze', {});
    case 'ledger.reconciliation_control.run':
      return sha('ledger.reconciliation_control.run', {
        controlId: request.controlId,
        asOf: request.asOf,
        margin: request.margin,
        reason: request.reason,
      });
    case 'ledger.reconciliation_control.lifecycle':
      return sha('ledger.reconciliation_control.lifecycle', {
        controlId: request.controlId,
        lifecycle: request.lifecycle,
        reason: request.reason,
      });
    case 'ledger.account_metadata.delete':
      return sha('ledger.account_metadata.delete', { accountId: request.accountId, key: request.key, reason: request.reason });
    case 'market.vendor.vet':
      return sha('market.vendor.vet', { vendorId: request.vendorId, decision: request.decision, reason: request.reason });
    case 'academy.ambassador.freeze':
      return sha('academy.ambassador.freeze', { userId: request.userId, reason: request.reason });
    case 'academy.ambassador.unfreeze':
      return sha('academy.ambassador.unfreeze', { userId: request.userId });
    case 'identity.account.unfreeze':
      return shaIdentity(request.userId, { reason: request.reason });
    case 'token.governance.settings.set':
      return sha(GOVERNANCE_SETTINGS_SET, {
        votingDelayMs: request.votingDelayMs,
        votingPeriodMs: request.votingPeriodMs,
        expectedRevision: request.revision,
      });
    case 'token.governance.role.set':
      return sha(GOVERNANCE_ROLE_SET, { userId: request.userId, role: request.role, expectedRevision: request.revision });
    case 'token.launch.issuer.set':
      return sha(LAUNCH_ISSUER_SET, {
        issuerId: request.issuerId,
        name: request.name,
        state: request.state,
        expectedRevision: request.revision,
      });
    case 'token.launch.event.create':
      return sha(LAUNCH_EVENT_CREATE, { event: request.event });
    case 'token.launch.event.move':
      return sha(LAUNCH_EVENT_MOVE, { eventId: request.eventId, to: request.to, expectedRevision: request.revision });
    case 'pay.deposit_address.unfreeze':
      return sha(DEPOSIT_ADDRESS_UNFREEZE, {
        freezeId: request.freezeId.toLowerCase(),
        userId: request.userId,
        networkId: request.networkId,
        address: request.address.toLowerCase(),
        reason: request.reason,
      });
    case 'identity.account.close':
      return shaIdentity(request.userId, { action: 'close', reasonCode: request.reasonCode, reason: request.reason });
    case 'identity.account.reopen':
      return shaIdentity(request.userId, { action: 'reopen', reason: request.reason });
    case 'identity.account.archive':
      return shaIdentity(request.userId, { action: 'archive', reasonCode: request.reasonCode, reason: request.reason });
    case 'identity.account.tier_move':
      return shaIdentity(request.userId, { action: 'tier_move', tierId: request.tierId, reason: request.reason });
    case 'identity.account.limit_override':
      return shaIdentity(request.userId, {
        action: 'limit_override',
        rail: request.rail,
        assetId: request.assetId,
        perTx: request.perTx ?? '',
        rolling24h: request.rolling24h ?? '',
        expiresAt: request.expiresAt,
        reason: request.reason,
      });
    case 'academy.ambassador.appoint':
      return sha('academy.ambassador.appoint', { userId: request.userId });
    case 'academy.residency.decide':
      return sha('academy.residency.decide', { id: request.id, decision: request.decision });
    case 'academy.cert.revoke':
      return sha('academy.cert.revoke', { publicId: request.publicId, reason: request.reason });
    case 'academy.cert.exception':
      return sha('academy.cert.exception', { userId: request.userId, certId: request.certId, reason: request.reason });
    case 'bank.card.status':
      return shaBank('bank.ops.setCardStatus', { cardId: request.cardId, status: request.status });
    case 'bank.card.funding':
      return shaBank('bank.ops.requestCardProgrammeFunding', {
        kind: request.fundingKind,
        amount: request.amount,
        threshold: request.threshold,
      });
    case 'market.listing.takedown':
      return sha('market.takedown', { listingId: request.listingId, reason: request.reason });
    // svc-market `listingReviewPayloadHash`: the listing, its review round as a decimal string, the decision and the reason.
    case 'market.listing.review':
      return sha('market.listing.review', {
        listingId: request.listingId,
        round: String(request.round),
        decision: request.decision,
        reason: request.reason,
      });
    case 'identity.auth_key.rotate':
      return shaIdentity('identity.auth_key_rotate', { keyId: request.keyId });
    case 'identity.auth_key.remove_old':
      return shaIdentity('identity.auth_key_remove_old', { keyIds: request.keyIds });
    case 'identity.approval_policy.set':
      return shaIdentity(APPROVAL_POLICY_SET_ACTION_TYPE, approvalPolicySetPayloadFields(request));
    case 'identity.staff.invite':
      return `sha256:${createHash('sha256')
        .update(staffChangePayloadText(staffInviteSubject(request)))
        .digest('hex')}`;
    case 'identity.kyc_document.open':
      return shaIdentity(KYC_DOCUMENT_GET, { documentId: request.documentId });
    case 'identity.kyc_selfie.decide':
      return shaIdentity(KYC_SELFIE_DECIDE, { selfieId: request.selfieId, decision: request.decision });
    case 'identity.kyc.approve':
      return shaIdentity(KYC_APPROVE, { recordId: request.recordId });
    case 'campaigns.waitlist.wave_release':
      return shaIdentity(WAVE_RELEASE_TARGET, { wave: request.wave, size: request.size });
    case 'ops.console_mode.on':
      return sha(request.kind, consoleModeApprovalFields(request.kind, request.reason));
    case 'ops.console_mode.off':
      return sha(request.kind, consoleModeApprovalFields(request.kind, null));
    case 'ops.hold.release':
      return sha(request.kind, staffHoldReleaseFields(request.holdNo, normaliseStaffHoldAmount(request.amount)));
    case 'ops.hold.confirm':
      return sha(request.kind, staffHoldConfirmFields(request.holdNo));
    case 'ops.reconciliation_alert.accept':
      return sha(OPS_ALERT_ACCEPT_ACTION, opsAlertAcceptFields(request.alertId, request.reason, request.evidenceHash));
    case 'ops.ledger.reverse':
      return sha(OPS_LEDGER_REVERSE_ACTION, opsReversalApprovalFields(request));
    case 'ops.capital.threshold.set':
      return sha(
        OPS_CAPITAL_THRESHOLD_ACTION,
        opsCapitalThresholdFields(request.assetId, request.minimum, request.contact, request.reason),
      );
    case 'ops.venue_cost.record':
      return sha('ops.venue_cost.record', {
        period: request.period,
        category: request.category,
        amount: normaliseCostAmount(request.amount),
        asset: request.asset,
        sourceNote: request.reason,
      });
    case 'protocol.pool.hide':
      return sha(request.kind, {
        targetId: poolTargetId(request.chainId, request.poolAddress),
        reasonCode: request.reasonCode,
        reason: request.reason,
      });
    case 'protocol.pool.restore':
      return sha(request.kind, { targetId: poolTargetId(request.chainId, request.poolAddress) });
    case 'protocol.market.delist':
      return sha(request.kind, { targetId: marketTargetId(request.symbol), reasonCode: request.reasonCode, reason: request.reason });
    case 'protocol.market.restore':
      return sha(request.kind, { targetId: marketTargetId(request.symbol) });
    case 'ops.restore.record':
      return sha(request.kind, { service: request.service, kind: request.stampKind, watermark: request.watermark });
    case 'ops.restore.finalize':
      return sha(request.kind, { restoreNo: request.restoreNo, cutOff: request.cutOff });
  }
}

export interface ProposeInput {
  readonly actionType: string;
  readonly targetService: string;
  readonly targetId: string;
  readonly expectedVersion: string;
  readonly payloadHash: string;
  readonly policyVersion: string;
}

export function proposeInputFor(request: DeskRequest): ProposeInput {
  const payloadHash = payloadHashFor(request);
  switch (request.kind) {
    case 'edge.kill':
      return {
        actionType: 'edge.kill',
        targetService: 'svc-edge',
        targetId: `kill:${request.module}`,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ledger.freeze':
      return {
        actionType: 'ledger.freeze',
        targetService: 'svc-ledger',
        targetId: 'posting_freeze',
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ledger.unfreeze':
      return {
        actionType: 'ledger.unfreeze',
        targetService: 'svc-ledger',
        targetId: 'posting_unfreeze',
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ledger.reconciliation_control.run':
      return {
        actionType: 'ledger.reconciliation_control.run',
        targetService: 'svc-ledger',
        targetId: 'posting_reconciliation_control.run',
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ledger.reconciliation_control.lifecycle':
      return {
        actionType: 'ledger.reconciliation_control.lifecycle',
        targetService: 'svc-ledger',
        targetId: 'posting_reconciliation_control.lifecycle',
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ledger.account_metadata.delete':
      return {
        actionType: 'ledger.account_metadata.delete',
        targetService: 'svc-ledger',
        targetId: 'posting_account_metadata.delete',
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'market.vendor.vet':
      return {
        actionType: request.kind,
        targetService: 'svc-market',
        targetId: request.kind,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'academy.ambassador.freeze':
    case 'academy.ambassador.unfreeze':
    case 'academy.ambassador.appoint':
    case 'academy.residency.decide':
    case 'academy.cert.revoke':
    case 'academy.cert.exception':
      return {
        actionType: request.kind,
        targetService: 'svc-academy',
        targetId: request.kind,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'bank.card.funding':
      return {
        actionType: 'bank.ops.requestCardProgrammeFunding',
        targetService: 'svc-bank',
        targetId: 'bank.ops.requestCardProgrammeFunding',
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'bank.card.status':
      return {
        actionType: 'bank.ops.setCardStatus',
        targetService: 'svc-bank',
        targetId: 'bank.ops.setCardStatus',
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'market.listing.takedown':
      return {
        actionType: 'market.takedown',
        targetService: 'svc-market',
        targetId: request.listingId,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'market.listing.review':
      return {
        actionType: 'market.listing.review',
        targetService: 'svc-market',
        targetId: request.listingId,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.account.close':
    case 'identity.account.reopen':
    case 'identity.account.archive':
      return {
        actionType:
          request.kind === 'identity.account.close'
            ? 'identity.account_close'
            : request.kind === 'identity.account.reopen'
              ? 'identity.account_reopen'
              : 'identity.account_archive',
        targetService: 'svc-identity',
        targetId: request.userId,
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.account.tier_move':
      return {
        actionType: 'identity.account_tier_move',
        targetService: 'svc-identity',
        targetId: request.userId,
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.account.limit_override':
      return {
        actionType: 'identity.change_limit',
        targetService: 'svc-identity',
        targetId: request.userId,
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.account.unfreeze':
      return {
        actionType: 'identity.account_unfreeze',
        targetService: 'svc-identity',
        targetId: request.userId,
        expectedVersion: request.version,
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.approval_policy.set':
      return {
        actionType: APPROVAL_POLICY_SET_ACTION_TYPE,
        targetService: 'svc-identity',
        targetId: APPROVAL_POLICY_SET_ACTION_TYPE,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.staff.invite': {
      const subject = staffInviteSubject(request);
      return {
        actionType: subject.actionType,
        targetService: subject.targetService,
        targetId: subject.targetId,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    }
    case 'identity.auth_key.rotate':
    case 'identity.auth_key.remove_old': {
      const verb = request.kind === 'identity.auth_key.rotate' ? 'identity.auth_key_rotate' : 'identity.auth_key_remove_old';
      return { actionType: verb, targetService: 'svc-identity', targetId: verb, expectedVersion: '1', payloadHash, policyVersion: 'v1' };
    }
    case 'identity.kyc_document.open':
      return {
        actionType: KYC_DOCUMENT_GET,
        targetService: 'svc-identity',
        targetId: KYC_DOCUMENT_GET,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.kyc_selfie.decide':
      return {
        actionType: KYC_SELFIE_DECIDE,
        targetService: 'svc-identity',
        targetId: KYC_SELFIE_DECIDE,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'identity.kyc.approve':
      return {
        actionType: KYC_APPROVE,
        targetService: 'svc-identity',
        targetId: KYC_APPROVE,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'campaigns.waitlist.wave_release':
      return {
        actionType: WAVE_RELEASE_TARGET,
        targetService: 'svc-identity',
        targetId: WAVE_RELEASE_TARGET,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'token.governance.settings.set':
    case 'token.governance.role.set': {
      const actionType = request.kind === 'token.governance.settings.set' ? GOVERNANCE_SETTINGS_SET : GOVERNANCE_ROLE_SET;
      return {
        actionType,
        targetService: 'svc-token',
        targetId: actionType,
        expectedVersion: request.revision,
        payloadHash,
        policyVersion: 'v1',
      };
    }
    case 'token.launch.issuer.set':
    case 'token.launch.event.move':
    case 'token.launch.event.create': {
      const actionType =
        request.kind === 'token.launch.issuer.set'
          ? LAUNCH_ISSUER_SET
          : request.kind === 'token.launch.event.move'
            ? LAUNCH_EVENT_MOVE
            : LAUNCH_EVENT_CREATE;
      return {
        actionType,
        targetService: 'svc-token',
        targetId: actionType,
        expectedVersion: request.kind === 'token.launch.event.create' ? '0' : request.revision,
        payloadHash,
        policyVersion: 'v1',
      };
    }
    case 'pay.deposit_address.unfreeze':
      return {
        actionType: DEPOSIT_ADDRESS_UNFREEZE,
        targetService: 'svc-pay',
        targetId: DEPOSIT_ADDRESS_UNFREEZE,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.console_mode.on':
    case 'ops.console_mode.off':
      return {
        actionType: request.kind,
        targetService: CONSOLE_MODE_TARGET_SERVICE,
        targetId: CONSOLE_MODE_TARGET_ID,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.hold.release':
    case 'ops.hold.confirm':
      return {
        actionType: request.kind,
        targetService: STAFF_HOLD_TARGET_SERVICE,
        targetId: staffHoldTargetId(request.holdNo),
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.reconciliation_alert.accept':
      return {
        actionType: OPS_ALERT_ACCEPT_ACTION,
        targetService: 'svc-ops',
        targetId: opsAlertAcceptFields(request.alertId, request.reason, request.evidenceHash).targetId,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.ledger.reverse':
      return {
        actionType: OPS_LEDGER_REVERSE_ACTION,
        targetService: OPS_LEDGER_REVERSE_TARGET_SERVICE,
        targetId: opsReversalTargetId(request.requestNo),
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.capital.threshold.set':
      return {
        actionType: OPS_CAPITAL_THRESHOLD_ACTION,
        targetService: OPS_CAPITAL_TARGET_SERVICE,
        targetId: opsCapitalThresholdTargetId(request.assetId),
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.venue_cost.record':
      return {
        actionType: 'ops.venue_cost.record',
        targetService: 'svc-ops',
        targetId: `venue-cost:${request.period}:${request.category}`,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'protocol.pool.hide':
    case 'protocol.pool.restore':
      return {
        actionType: request.kind,
        targetService: 'svc-ops',
        targetId: poolTargetId(request.chainId, request.poolAddress),
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'protocol.market.delist':
    case 'protocol.market.restore':
      return {
        actionType: request.kind,
        targetService: 'svc-ops',
        targetId: marketTargetId(request.symbol),
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.restore.record':
      return {
        actionType: request.kind,
        targetService: 'svc-ops',
        targetId: `watermark:${request.service}:${request.stampKind}`,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
    case 'ops.restore.finalize':
      return {
        actionType: request.kind,
        targetService: 'svc-ops',
        targetId: `restore:${request.restoreNo}`,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      };
  }
}
