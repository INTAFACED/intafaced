import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import type { TradeCtx } from '@/lib/trade-ops/edge';
import { readMatchingApproval } from '@/lib/trade-ops/matching-edge';
import { ok, refused, type Outcome } from '@/lib/trade-ops/outcome';
import { buildProposal, parseDraft, versionStates, type FeeVersionRow } from '@/lib/trade-ops/fees-versions-model';
import {
  FEE_SCHEDULE_SET_ACTION_TYPE,
  FEE_SCHEDULE_TARGET_ID,
  FEE_SCHEDULE_TARGET_SERVICE,
  feeScheduleSetPayloadHash,
  type FeeScheduleSetBody,
} from '@/lib/trade-ops/fees-hash';
import {
  draftFeeNotice,
  loadFeesDesk,
  proposeFeeSchedule,
  publishFeeNotice,
  readBuilderCaps,
  readFeeHistory,
  requestFeeNoticePublish,
  writeFeeSchedule,
} from '@/lib/trade-ops/fees-calls';

export const dynamic = 'force-dynamic';

const TOKEN = /^[A-Za-z0-9_.:-]{1,128}$/;
const VERSION = /^(?:0|[1-9]\d*)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (code: string, message: string) => refused(code, message, 400);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function proposalBody(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<FeeScheduleSetBody>> {
  const draft = parseDraft(body.draft);
  if (!draft) return bad('trade_ops.fee_draft_invalid', 'The proposal is not complete. Read the versions again.');
  const basis = str(body.basisVersion);
  if (!VERSION.test(basis))
    return bad('trade_ops.fee_draft_invalid', 'Read the versions again: the version the form started from is missing.');
  const read = await readFeeHistory(ctx);
  if (read.kind !== 'ok') return read;
  const base: FeeVersionRow | undefined = read.data.history.find((row) => row.version === read.data.version);
  if (!base)
    return refused(
      'trade_ops.fee_no_base_version',
      'No version is stored, so there is nothing to start from: the boot schedule applies until a first version is written.',
      409,
    );
  if (basis !== read.data.version)
    return refused('fee_schedule_stale', `The versions changed since you read them (now v${read.data.version}). Read them again.`, 409);
  let check = buildProposal(base, draft, str(body.reason), new Date(), null);
  if (!check.ok && check.code === 'trade.builder_fee_venue_unknown') {
    const caps = await readBuilderCaps(ctx);
    if (caps.kind !== 'ok') return caps;
    check = buildProposal(base, draft, str(body.reason), new Date(), caps.data);
  }
  if (!check.ok) return bad(check.code, check.message);
  return ok({
    schedule: check.schedule,
    effectiveAt: check.effectiveAt,
    expectedVersion: read.data.version,
    reason: str(body.reason).trim(),
  });
}

async function handler(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<unknown>> {
  switch (body.action) {
    case 'read':
      return ok(await loadFeesDesk(ctx));

    case 'propose': {
      const proposal = await proposalBody(ctx, body);
      if (proposal.kind !== 'ok') return proposal;
      const filed = await proposeFeeSchedule(ctx, proposal.data);
      return filed.kind === 'ok' ? ok({ approval: filed.data, payloadHash: feeScheduleSetPayloadHash(proposal.data) }, filed.asOf) : filed;
    }

    case 'apply': {
      if (!TOKEN.test(str(body.approvalId).trim())) return bad('trade_ops.approval_id_invalid', 'Enter the id of an APPROVED request.');
      const approvalId = str(body.approvalId).trim();
      const proposal = await proposalBody(ctx, body);
      if (proposal.kind !== 'ok') return proposal;
      const approval = await readMatchingApproval(ctx, approvalId);
      if (approval.kind !== 'ok') return approval;
      const a = approval.data;
      if (a.status !== 'APPROVED')
        return refused(
          a.status === 'PENDING' ? 'action_approval.pending' : 'action_approval.not_approved',
          a.status === 'PENDING'
            ? 'This request is still waiting for a second founder. Nothing was written.'
            : `This request is ${a.status}, not APPROVED. Nothing was written.`,
          409,
        );
      if (
        a.actionType !== FEE_SCHEDULE_SET_ACTION_TYPE ||
        a.targetService !== FEE_SCHEDULE_TARGET_SERVICE ||
        a.targetId !== FEE_SCHEDULE_TARGET_ID
      )
        return refused('trade_ops.fee_approval_mismatch', 'That approval is for a different change. Nothing was written.', 409);
      if (a.payloadHash !== feeScheduleSetPayloadHash(proposal.data))
        return refused(
          'trade_ops.fee_approval_mismatch',
          'That approval is for different rates, a different time or reason. Nothing was written.',
          409,
        );
      return writeFeeSchedule(ctx, { ...proposal.data, approvalId, operationId: a.operationId });
    }

    case 'notice-draft': {
      const version = str(body.version);
      const title = str(body.title).trim();
      const text = str(body.body).trim();
      if (!VERSION.test(version)) return bad('trade_ops.notice_version_missing', 'Choose the version the notice is for.');
      if (title === '' || title.length > 200) return bad('trade_ops.notice_title', 'Write a title of 1 to 200 characters.');
      if (text === '' || text.length > 8000) return bad('trade_ops.notice_body', 'Write the notice text, 1 to 8000 characters.');
      const read = await readFeeHistory(ctx);
      if (read.kind !== 'ok') return read;
      const row = read.data.history.find((r) => r.version === version);
      if (!row) return bad('trade_ops.notice_version_missing', `There is no version v${version}. Read the versions again.`);
      if (versionStates(read.data.history, new Date()).get(version) !== 'scheduled')
        return refused(
          'notify.notice_effective_invalid',
          `v${version} is already in force, so a notice can no longer come before it.`,
          409,
        );
      return draftFeeNotice(ctx, { version, effectiveAt: row.effectiveAt, title, body: text });
    }

    case 'notice-request':
      if (!UUID.test(str(body.noticeId))) return bad('trade_ops.notice_missing', 'Save the notice draft first.');
      return requestFeeNoticePublish(ctx, str(body.noticeId));

    case 'notice-publish': {
      if (!UUID.test(str(body.noticeId))) return bad('trade_ops.notice_missing', 'Save the notice draft first.');
      if (!TOKEN.test(str(body.approvalId).trim())) return bad('trade_ops.approval_id_invalid', 'Enter the id of an APPROVED request.');
      const approval = await readMatchingApproval(ctx, str(body.approvalId).trim());
      if (approval.kind !== 'ok') return approval;
      const a = approval.data;
      if (a.status !== 'APPROVED')
        return refused(
          a.status === 'PENDING' ? 'action_approval.pending' : 'action_approval.not_approved',
          a.status === 'PENDING'
            ? 'This request is still waiting for a second founder. Nothing was published.'
            : `This request is ${a.status}, not APPROVED. Nothing was published.`,
          409,
        );
      if (a.actionType !== 'notify.notice.publish' || a.targetService !== 'svc-notify' || a.targetId !== str(body.noticeId))
        return refused('trade_ops.notice_approval_mismatch', 'That approval is for a different notice. Nothing was published.', 409);
      return publishFeeNotice(ctx, { noticeId: str(body.noticeId), approvalId: a.approvalId, operationId: a.operationId });
    }

    default:
      return bad('trade_ops.bad_action', 'Unknown fees action.');
  }
}

export const POST = (req: Request) => tradeOpsRoute(req, handler);
