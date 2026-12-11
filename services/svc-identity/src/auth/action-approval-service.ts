import { createHash, timingSafeEqual } from 'node:crypto';
import type {
  ActionApproval,
  ActionApprovalConsumeInput,
  ActionApprovalPolicy as GovernedPolicy,
  ActionApprovalPolicyEntry,
  ActionApprovalProposeInput,
} from '@intafaced/contracts';
import {
  SAME_PERSON_APPROVAL_TTL_SECONDS,
  isConsumableApproval,
  isSamePersonActionType,
  namesAreNotActionApproval,
  samePersonTargetService,
} from '@intafaced/contracts/action-approval';
import {
  ACTION_APPROVAL_ALREADY_APPROVED,
  ACTION_APPROVAL_AUDIENCE_MISMATCH,
  ACTION_APPROVAL_POLICY_CHANGED,
  ACTION_APPROVAL_POLICY_UNSET,
  governedActionTypeOf,
} from '@intafaced/contracts/action-approval-policy';
import {
  type ActionAudience,
  type ApprovalSubject,
  type FounderDirectory,
  audienceOfApproval,
  inFounderNamespace,
} from './action-approval-audience.js';
import { type ApprovalPolicySource, approvalPolicyEntries } from './action-approval-policy.js';
import {
  type ActionApprovalStore,
  type StoredApproval,
  approvalProvenance,
  newApprovalIds,
  toActionApproval,
} from './action-approval-store.js';
import { stepUpPurposeOf } from './passkey-purposes.js';

const ACTION_APPROVAL_TTL_UNSET = 'action_approval.ttl_unset' as const;

export type ActionApprovalErrorCode =
  | typeof ACTION_APPROVAL_TTL_UNSET
  | 'action_approval.not_found'
  | 'action_approval.not_pending'
  | 'action_approval.not_approved'
  | 'action_approval.same_person'
  | 'action_approval.payload_mismatch'
  | 'action_approval.target_mismatch'
  | 'action_approval.expired'
  | 'action_approval.consumed'
  | 'action_approval.not_requester'
  | 'action_approval.service_mismatch'
  | 'action_approval.type_not_four_eyes'
  | 'action_approval.operator_only'
  | 'action_approval.trade_ops_only'
  | 'action_approval.founder_only'
  | 'action_approval.founders_unavailable'
  | 'action_approval.type_not_same_person'
  | 'action_approval.already_terminal'
  | typeof ACTION_APPROVAL_POLICY_UNSET
  | typeof ACTION_APPROVAL_POLICY_CHANGED
  | typeof ACTION_APPROVAL_AUDIENCE_MISMATCH
  | typeof ACTION_APPROVAL_ALREADY_APPROVED;

export class ActionApprovalError extends Error {
  constructor(
    message: string,
    readonly code: ActionApprovalErrorCode,
  ) {
    super(message);
    this.name = 'ActionApprovalError';
  }
}

export type ActionApprovalPolicy = {
  readonly ttlSeconds: number | undefined;
  readonly founders?: FounderDirectory | undefined;
  readonly policies?: ApprovalPolicySource | undefined;
};

export function payloadHashesEqual(a: string, b: string): boolean {
  const da = createHash('sha256').update(a).digest();
  const db = createHash('sha256').update(b).digest();
  return timingSafeEqual(da, db);
}

export class ActionApprovalService {
  constructor(
    private readonly store: ActionApprovalStore,
    private readonly policy: ActionApprovalPolicy,
    private readonly clock: () => Date = () => new Date(),
    private readonly onSamePersonConsumed?: (row: StoredApproval, at: Date) => Promise<void>,
  ) {}

  async propose(requesterId: string, input: ActionApprovalProposeInput): Promise<ActionApproval> {
    if (isSamePersonActionType(input.actionType)) {
      throw new ActionApprovalError(
        'this action type is a same-person step-up, not a four-eyes approval',
        'action_approval.type_not_four_eyes',
      );
    }
    const governed = governedActionTypeOf(input.actionType) === null ? null : this.requirePolicy(input.actionType);
    const ttl = this.policy.ttlSeconds;
    if (ttl === undefined) {
      throw new ActionApprovalError('action-approval lifetime is unpublished; identity does not invent hours', ACTION_APPROVAL_TTL_UNSET);
    }
    if (governed && input.targetService !== governed.applier) {
      throw new ActionApprovalError('this action type is applied only by the service its policy names', 'action_approval.service_mismatch');
    }
    const lifetime = governed ? Math.min(ttl, governed.maxAgeSeconds) : ttl;
    const now = this.clock();
    const ids = newApprovalIds();
    const row: StoredApproval = {
      approvalId: ids.approvalId,
      actionType: input.actionType,
      targetService: input.targetService,
      targetId: input.targetId,
      expectedVersion: input.expectedVersion,
      payloadHash: input.payloadHash,
      requesterId,
      approverId: null,
      policyVersion: input.policyVersion,
      operationId: ids.operationId,
      status: 'PENDING',
      createdAt: now,
      expiresAt: new Date(now.getTime() + lifetime * 1000),
      approvedAt: null,
      consumedAt: null,
      ...(governed ? { approvalsRequired: governed.requiredApprovals, policyHash: governed.version, approvalsGiven: 0 } : {}),
    };
    return toActionApproval(await this.store.insert(row));
  }

  async createSamePerson(
    principal: { readonly userId: string; readonly sessionId: string },
    input: { readonly actionType: string; readonly payloadHash: string },
  ): Promise<ActionApproval> {
    if (!isSamePersonActionType(input.actionType) || stepUpPurposeOf(input.actionType) !== 'money_out') {
      throw new ActionApprovalError('this action type does not take a same-person step-up', 'action_approval.type_not_same_person');
    }
    const now = this.clock();
    const approvalId = newApprovalIds().approvalId;
    const row: StoredApproval = {
      approvalId,
      actionType: input.actionType,
      targetService: samePersonTargetService(input.actionType),
      targetId: input.actionType,
      expectedVersion: '1',
      payloadHash: input.payloadHash,
      requesterId: principal.userId,
      approverId: principal.userId,
      policyVersion: 'step-up-v1',
      operationId: approvalId,
      status: 'APPROVED',
      createdAt: now,
      expiresAt: new Date(now.getTime() + SAME_PERSON_APPROVAL_TTL_SECONDS * 1000),
      approvedAt: now,
      consumedAt: null,
      kind: 'same_person',
      sessionId: principal.sessionId,
    };
    return toActionApproval(await this.store.insert(row));
  }

  async approve(approverId: string, approvalId: string, expectedPayloadHash: string): Promise<ActionApproval> {
    const row = await this.loadLive(approvalId);
    if (row.status !== 'PENDING') {
      throw this.terminal(row, 'action_approval.not_pending');
    }
    if (row.requesterId.toLowerCase() === approverId.toLowerCase()) {
      throw new ActionApprovalError('the requester cannot approve their own action', 'action_approval.same_person');
    }
    if (!payloadHashesEqual(row.payloadHash, expectedPayloadHash)) {
      throw new ActionApprovalError('the approval is for a different payload than the one reviewed', 'action_approval.payload_mismatch');
    }
    const governed = this.governedPolicyOf(row);
    if (governed) {
      if (governed.approverAudience === 'founder' || inFounderNamespace(row)) await this.requireFounders(row, { approverId });
      const vote = await this.store.casVote(approvalId, approverId, this.clock());
      if (vote.kind === 'already_approved') {
        throw new ActionApprovalError('this person has already approved this request', ACTION_APPROVAL_ALREADY_APPROVED);
      }
      if (vote.kind === 'not_pending') throw this.terminal(await this.loadLive(approvalId), 'action_approval.not_pending');
      return toActionApproval(vote.row);
    }
    if (audienceOfApproval(row) === 'founder') {
      await this.requireFounders(row, { approverId });
    }
    const next = await this.store.casApprove(approvalId, approverId, this.clock());
    if (!next) throw this.terminal(await this.loadLive(approvalId), 'action_approval.not_pending');
    return toActionApproval(next);
  }

  async reject(actorId: string, approvalId: string): Promise<ActionApproval> {
    const row = await this.loadLive(approvalId);
    if (row.status !== 'PENDING') {
      throw this.terminal(row, 'action_approval.not_pending');
    }
    if (row.requesterId.toLowerCase() === actorId.toLowerCase()) {
      throw new ActionApprovalError('the requester cannot reject as checker; revoke instead', 'action_approval.same_person');
    }
    const next = await this.store.casReject(approvalId, actorId, this.clock());
    if (!next) throw this.terminal(await this.loadLive(approvalId), 'action_approval.not_pending');
    return toActionApproval(next);
  }

  async revoke(actorId: string, approvalId: string): Promise<ActionApproval> {
    const row = await this.loadLive(approvalId);
    if (row.status !== 'PENDING' && row.status !== 'APPROVED') {
      throw this.terminal(row, 'action_approval.already_terminal');
    }
    if (row.requesterId !== actorId) {
      throw new ActionApprovalError('only the requester can revoke', 'action_approval.not_requester');
    }
    const next = await this.store.casRevoke(approvalId, actorId, this.clock());
    if (!next) throw this.terminal(await this.loadLive(approvalId), 'action_approval.already_terminal');
    return toActionApproval(next);
  }

  async consume(callerService: string, input: ActionApprovalConsumeInput): Promise<ActionApproval> {
    const row = await this.loadLive(input.approvalId);
    if (row.status === 'CONSUMED') {
      return this.consumedAgain(row, callerService, input);
    }
    const { founderAttestation } = await this.consumable(row, callerService, input);
    const consumedAt = this.clock();
    const next = await this.store.casConsume({
      ...input,
      now: consumedAt,
      requestId: input.requestId ?? null,
      consumedByService: callerService,
      consumedByPrincipal: input.consumerPrincipalId ?? null,
    });
    if (!next) {
      const again = await this.loadLive(input.approvalId);
      if (again.status === 'CONSUMED') return this.consumedAgain(again, callerService, input);
      throw this.terminal(again, 'action_approval.not_approved');
    }
    if (next.kind === 'same_person') await this.onSamePersonConsumed?.(next, consumedAt);
    return { ...toActionApproval(next), ...approvalProvenance(next), ...founderAttestation };
  }

  async check(callerService: string, input: ActionApprovalConsumeInput): Promise<void> {
    const row = await this.loadLive(input.approvalId);
    if (row.status === 'CONSUMED') throw new ActionApprovalError('approval already consumed', 'action_approval.consumed');
    await this.consumable(row, callerService, input);
  }

  private async consumable(
    row: StoredApproval,
    callerService: string,
    input: ActionApprovalConsumeInput,
  ): Promise<{ founderAttestation: { approverIsFounder: true; requesterIsFounder: true } | null }> {
    if (callerService !== input.targetService || callerService !== row.targetService) {
      throw new ActionApprovalError('consume is only for the target service', 'action_approval.service_mismatch');
    }
    if (!payloadHashesEqual(row.payloadHash, input.payloadHash)) {
      throw new ActionApprovalError('payload hash does not match the approved action', 'action_approval.payload_mismatch');
    }
    if (row.targetId !== input.targetId || row.expectedVersion !== input.expectedVersion || row.operationId !== input.operationId) {
      throw new ActionApprovalError('target, version, or operation id does not match', 'action_approval.target_mismatch');
    }
    this.requireConsumer(row, input);
    const governed = this.governedPolicyOf(row);
    if (governed && callerService !== governed.applier) {
      throw new ActionApprovalError('this action type is applied only by the service its policy names', 'action_approval.service_mismatch');
    }
    if (!isConsumableApproval(toActionApproval(row))) {
      throw this.terminal(row, 'action_approval.not_approved');
    }
    let founderAttestation: { approverIsFounder: true; requesterIsFounder: true } | null = null;
    if (governed) {
      const approvers = await this.distinctApprovers(row);
      if (approvers.length < governed.requiredApprovals) {
        throw new ActionApprovalError('the request does not yet have the approvals its policy requires', 'action_approval.not_approved');
      }
      if (governed.approverAudience === 'founder' || inFounderNamespace(row)) {
        for (const approverId of approvers) founderAttestation = await this.requireFounders(row, { approverId });
      }
    } else if (audienceOfApproval(row) === 'founder') {
      founderAttestation = await this.requireFounders(row, { approverId: row.approverId });
    }
    return { founderAttestation };
  }

  private requireConsumer(row: StoredApproval, input: ActionApprovalConsumeInput): void {
    const samePerson = row.kind === 'same_person';
    const hasPrincipal = input.principalUserId !== undefined || input.principalSessionId !== undefined;
    if (samePerson !== hasPrincipal) {
      throw new ActionApprovalError('approval kind does not match this consume', 'action_approval.target_mismatch');
    }
    if (samePerson && (row.requesterId !== input.principalUserId || row.sessionId !== input.principalSessionId)) {
      throw new ActionApprovalError(
        'only the user and session that proved the factor can consume this approval',
        'action_approval.not_requester',
      );
    }
  }

  private consumedAgain(row: StoredApproval, callerService: string, input: ActionApprovalConsumeInput): ActionApproval {
    const sameRequest =
      input.requestId !== undefined &&
      row.consumedRequestId === input.requestId &&
      row.consumedByService === callerService &&
      (row.consumedByPrincipal ?? null) === (input.consumerPrincipalId ?? null);
    if (!sameRequest) {
      throw new ActionApprovalError('approval already consumed', 'action_approval.consumed');
    }
    if (!payloadHashesEqual(row.payloadHash, input.payloadHash)) {
      throw new ActionApprovalError('payload hash does not match the approved action', 'action_approval.payload_mismatch');
    }
    if (row.targetId !== input.targetId || row.expectedVersion !== input.expectedVersion || row.operationId !== input.operationId) {
      throw new ActionApprovalError('target, version, or operation id does not match', 'action_approval.target_mismatch');
    }
    if (callerService !== input.targetService || callerService !== row.targetService) {
      throw new ActionApprovalError('consume is only for the target service', 'action_approval.service_mismatch');
    }
    this.requireConsumer(row, input);
    return {
      ...toActionApproval(row),
      ...approvalProvenance(row),
      consumption: 'already_consumed_by_this_request',
    };
  }

  async listForCaller(
    callerId: string,
    view: 'pending' | 'mine',
    limit: number,
    access: { readonly operator: boolean; readonly founder: boolean; readonly tradeOps?: boolean },
  ): Promise<{ readonly approvals: ActionApproval[]; readonly pageFull: boolean }> {
    if (view === 'mine') {
      const rows = await this.store.listByRequester(callerId, limit);
      return { approvals: rows.map(toActionApproval), pageFull: rows.length === limit };
    }
    const rows = await this.store.listPendingExcept(callerId, limit);
    const visible = [];
    const caller = callerId.toLowerCase();
    for (const row of rows) {
      const audience = this.visibleAudienceOf(row);
      if (audience === 'self') continue;
      if (row.approvalsRequired != null && (await this.store.listVotes(row.approvalId)).some((v) => v.approverId.toLowerCase() === caller))
        continue;
      if (audience === 'founder' && access.founder) visible.push(toActionApproval(row));
      else if (audience === 'trade_ops' && access.tradeOps) visible.push(toActionApproval(row));
      else if (audience === 'operator' && access.operator) visible.push(toActionApproval(row));
    }
    return { approvals: visible, pageFull: rows.length === limit };
  }

  async getForCaller(
    callerId: string,
    approvalId: string,
    access: { readonly operator: boolean; readonly founder: boolean; readonly tradeOps?: boolean; readonly adminRead?: boolean },
  ): Promise<ActionApproval> {
    const row = await this.store.get(approvalId);
    if (!row) throw new ActionApprovalError('approval not found', 'action_approval.not_found');
    const party =
      row.requesterId.toLowerCase() === callerId.toLowerCase() ||
      (row.approverId !== null && row.approverId.toLowerCase() === callerId.toLowerCase());
    if (!party) {
      const audience = this.visibleAudienceOf(row);
      const allowed =
        audience === 'founder'
          ? access.founder
          : audience === 'trade_ops'
            ? access.tradeOps === true
            : audience === 'operator'
              ? access.operator
              : false;
      if (!allowed) throw new ActionApprovalError('this approval is not visible to this session', 'action_approval.not_requester');
    }
    if (!party && access.adminRead !== true) return toActionApproval(row);
    return { ...toActionApproval(row), ...approvalProvenance(row) };
  }

  async partiesOf(approvalId: string): Promise<{ readonly requesterId: string; readonly approverId: string | null } | null> {
    const row = await this.store.get(approvalId);
    return row ? { requesterId: row.requesterId, approverId: row.approverId } : null;
  }

  async subjectOf(approvalId: string): Promise<ApprovalSubject | null> {
    const row = await this.store.get(approvalId);
    return row ? { actionType: row.actionType, targetService: row.targetService, targetId: row.targetId, kind: row.kind } : null;
  }

  async isFounder(userId: string): Promise<boolean> {
    try {
      return (await this.policy.founders?.isFounder(userId)) === true;
    } catch {
      throw new ActionApprovalError('the founder list could not be read; nothing was changed', 'action_approval.founders_unavailable');
    }
  }

  private async requireFounders(
    row: StoredApproval,
    parties: { readonly approverId: string | null },
  ): Promise<{ approverIsFounder: true; requesterIsFounder: true }> {
    const approverId = parties.approverId;
    const ok =
      approverId !== null &&
      approverId.toLowerCase() !== row.requesterId.toLowerCase() &&
      (await this.isFounder(approverId)) &&
      (await this.isFounder(row.requesterId));
    if (!ok) {
      throw new ActionApprovalError(
        'this action type needs a distinct proposer and approver who are both founders',
        'action_approval.founder_only',
      );
    }
    return { approverIsFounder: true, requesterIsFounder: true };
  }

  audienceFor(subject: ApprovalSubject, whenUnset: 'refuse' | 'default' = 'refuse'): ActionAudience {
    if (subject.kind === 'same_person' || governedActionTypeOf(subject.actionType) === null) return audienceOfApproval(subject);
    if (inFounderNamespace(subject)) {
      if (whenUnset === 'refuse') this.requirePolicy(subject.actionType);
      return 'founder';
    }
    if (whenUnset === 'default') {
      const found = this.lookupPolicy(subject.actionType);
      return found ? found.approverAudience : audienceOfApproval(subject);
    }
    return this.requirePolicy(subject.actionType).approverAudience;
  }

  isGoverned(subject: ApprovalSubject): boolean {
    return subject.kind !== 'same_person' && governedActionTypeOf(subject.actionType) !== null;
  }

  policyEntries(): ActionApprovalPolicyEntry[] {
    return approvalPolicyEntries(this.policy.policies);
  }

  private lookupPolicy(actionType: string): GovernedPolicy | null {
    const type = governedActionTypeOf(actionType);
    if (type === null || !this.policy.policies) return null;
    try {
      const found = this.policy.policies(type);
      return found.state === 'set' ? found.policy : null;
    } catch {
      return null;
    }
  }

  private requirePolicy(actionType: string): GovernedPolicy {
    const found = this.lookupPolicy(actionType);
    if (!found) {
      throw new ActionApprovalError(
        'the owner has not set the approval policy for this action type; nothing was changed',
        ACTION_APPROVAL_POLICY_UNSET,
      );
    }
    return found;
  }

  private governedPolicyOf(row: StoredApproval): GovernedPolicy | null {
    if (row.kind === 'same_person') return null;
    const governedType = governedActionTypeOf(row.actionType) !== null;
    if (!governedType && row.approvalsRequired == null) return null;
    const changed = () =>
      new ActionApprovalError(
        'the approval policy for this action type changed after the request was made; propose it again',
        ACTION_APPROVAL_POLICY_CHANGED,
      );
    if (!governedType) throw changed();
    const current = this.requirePolicy(row.actionType);
    if (
      row.approvalsRequired == null ||
      row.policyHash == null ||
      row.policyHash !== current.version ||
      row.approvalsRequired !== current.requiredApprovals
    ) {
      throw changed();
    }
    return current;
  }

  private async distinctApprovers(row: StoredApproval): Promise<string[]> {
    const requester = row.requesterId.toLowerCase();
    const seen = new Map<string, string>();
    for (const vote of await this.store.listVotes(row.approvalId)) {
      const key = vote.approverId.toLowerCase();
      if (key !== requester && !seen.has(key)) seen.set(key, vote.approverId);
    }
    return [...seen.values()];
  }

  private visibleAudienceOf(row: StoredApproval): ActionAudience {
    return this.audienceFor(row, 'default');
  }

  namesAreNotAuthority(input: { readonly actorId?: string | null; readonly confirmActorId?: string | null }): true {
    return namesAreNotActionApproval(input);
  }

  private async loadLive(approvalId: string): Promise<StoredApproval> {
    const expired = await this.store.casExpire(approvalId, this.clock());
    if (!expired) throw new ActionApprovalError('approval not found', 'action_approval.not_found');
    if (expired.status === 'EXPIRED') {
      throw new ActionApprovalError('approval expired', 'action_approval.expired');
    }
    return expired;
  }

  private terminal(row: StoredApproval, fallback: ActionApprovalErrorCode): ActionApprovalError {
    if (row.status === 'EXPIRED') return new ActionApprovalError('approval expired', 'action_approval.expired');
    if (row.status === 'CONSUMED') return new ActionApprovalError('approval already consumed', 'action_approval.consumed');
    if (row.status === 'REJECTED' || row.status === 'REVOKED') {
      return new ActionApprovalError(`approval is ${row.status}`, 'action_approval.already_terminal');
    }
    return new ActionApprovalError(`approval is ${row.status}`, fallback);
  }
}
