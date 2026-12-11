import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import { serviceCode } from './approvals';
import { parseApproval } from './approvals-parse';
import { MATCHING_EXPECTED_VERSION, MATCHING_POLICY_VERSION, MATCHING_TARGET_SERVICE } from './matching-controls';
import { ok, refused, type Outcome } from './outcome';
import {
  parseRulebookCheck,
  parseRulebookHistory,
  parseRulebookPublish,
  type MatchingAnswer,
  type RulebookCheck,
  type RulebookDraft,
  type RulebookHistory,
  type RulebookPublished,
} from './rulebook-model';

export interface RulebookDeskView {
  readonly history: Outcome<RulebookHistory>;
  readonly asOf: string;
}

export async function loadRulebookDesk(ctx: TradeCtx): Promise<RulebookDeskView> {
  const history = await edgeCall(ctx, { method: 'GET', path: '/api/v1/rulebook/versions', parse: parseRulebookHistory });
  return { history, asOf: new Date().toISOString() };
}

function draftBody(draft: RulebookDraft): Record<string, unknown> {
  return {
    version: draft.version,
    sections: draft.sections,
    ...(draft.effectiveAt.trim() ? { effectiveAt: draft.effectiveAt.trim() } : {}),
  };
}

function answered<T>(o: Outcome<MatchingAnswer<T>>): Outcome<T> {
  if (o.kind !== 'ok') return o;
  return o.data.accepted ? ok(o.data.data, o.asOf) : refused(o.data.code, o.data.message, 409, null, o.asOf);
}

export async function checkRulebookDraft(ctx: TradeCtx, draft: RulebookDraft): Promise<Outcome<RulebookCheck>> {
  return answered(
    await edgeCall(ctx, { method: 'POST', path: '/admin/matching/rulebook/check', body: draftBody(draft), parse: parseRulebookCheck }),
  );
}

export async function proposeRulebook(ctx: TradeCtx, check: RulebookCheck): Promise<Outcome<ActionApproval>> {
  const o = await edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: check.actionType,
        targetService: MATCHING_TARGET_SERVICE,
        targetId: check.targetId,
        expectedVersion: MATCHING_EXPECTED_VERSION,
        payloadHash: check.payloadHash,
        policyVersion: MATCHING_POLICY_VERSION,
      },
      parseApproval,
    ),
  );
  if (o.kind !== 'refused') return o;
  const code = serviceCode(o.code, o.message);
  return code === o.code ? o : { ...o, code };
}

export async function publishRulebook(
  ctx: TradeCtx,
  draft: RulebookDraft,
  approval: { readonly approvalId: string; readonly operationId: string },
): Promise<Outcome<RulebookPublished>> {
  return answered(
    await edgeCall(ctx, {
      method: 'POST',
      path: '/admin/matching/rulebook/publish',
      body: { ...draftBody(draft), approvalId: approval.approvalId, operationId: approval.operationId },
      parse: parseRulebookPublish,
    }),
  );
}
