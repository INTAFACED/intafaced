import 'server-only';
import { createHash } from 'node:crypto';
import type { ActionApproval } from '@intafaced/contracts';
import { parseApproval } from './approvals-parse';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import { ok, type Outcome } from './outcome';
import { parseFeeHistory, type FeeHistory, type FeeVersionRow } from './fees-versions-model';
import { parseBuilderCaps, type BuilderCaps } from './builder-fees-model';
import {
  parseConvertQuotes,
  parseConvertSettings,
  parseFeeNotice,
  parseNoticeProposal,
  parseOnrampFeesNotKnown,
  parseOnrampQuotes,
  parseSnapshotRuns,
  parseVenueSellQuotes,
  type ConvertQuote,
  type ConvertSettings,
  type FeeNotice,
  type OnrampFeesNotKnown,
  type OnrampQuote,
  type SnapshotRun,
  type VenueSellQuote,
} from './fees-desk-parse';
import {
  FEE_SCHEDULE_POLICY_VERSION,
  FEE_SCHEDULE_SET_ACTION_TYPE,
  FEE_SCHEDULE_TARGET_ID,
  FEE_SCHEDULE_TARGET_SERVICE,
  feeScheduleSetPayloadHash,
  type FeeScheduleSetBody,
} from './fees-hash';

const FEES_DESK_ROWS = 50;

export const readFeeHistory = (ctx: TradeCtx): Promise<Outcome<FeeHistory>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.fees.get', 'query', undefined, parseFeeHistory));

const readSnapshotRuns = (ctx: TradeCtx): Promise<Outcome<SnapshotRun[]>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.fees.snapshots', 'query', { limit: 20 }, parseSnapshotRuns));

const readConvertSettings = (ctx: TradeCtx): Promise<Outcome<ConvertSettings>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.convertDesk.settings', 'query', undefined, parseConvertSettings));

const readSellQuotes = (ctx: TradeCtx): Promise<Outcome<ConvertQuote[]>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.convertDesk.quotes', 'query', { side: 'sell', limit: FEES_DESK_ROWS }, parseConvertQuotes));

const readVenueSellQuotes = (ctx: TradeCtx): Promise<Outcome<VenueSellQuote[]>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.convertDesk.venueSellQuotes', 'query', { limit: FEES_DESK_ROWS }, parseVenueSellQuotes));

const readOnrampQuotes = (ctx: TradeCtx): Promise<Outcome<OnrampQuote[]>> =>
  edgeCall(ctx, trpcSpec('bank', 'ops.onrampQuotes', 'query', { limit: FEES_DESK_ROWS }, parseOnrampQuotes));

const readOnrampFeesNotKnown = (ctx: TradeCtx): Promise<Outcome<OnrampFeesNotKnown>> =>
  edgeCall(ctx, trpcSpec('bank', 'ops.onrampFeesNotKnown', 'query', { limit: FEES_DESK_ROWS }, parseOnrampFeesNotKnown));

export interface FeesDeskView {
  readonly fees: Outcome<FeeHistory>;
  readonly snapshots: Outcome<SnapshotRun[]>;
  readonly convert: Outcome<ConvertSettings>;
  readonly sellQuotes: Outcome<ConvertQuote[]>;
  readonly venueSellQuotes: Outcome<VenueSellQuote[]>;
  readonly onrampQuotes: Outcome<OnrampQuote[]>;
  readonly onrampFeesNotKnown: Outcome<OnrampFeesNotKnown>;
  readonly asOf: string;
}

export async function loadFeesDesk(ctx: TradeCtx): Promise<FeesDeskView> {
  const [fees, snapshots, convert, sellQuotes, venueSellQuotes, onrampQuotes, onrampFeesNotKnown] = await Promise.all([
    readFeeHistory(ctx),
    readSnapshotRuns(ctx),
    readConvertSettings(ctx),
    readSellQuotes(ctx),
    readVenueSellQuotes(ctx),
    readOnrampQuotes(ctx),
    readOnrampFeesNotKnown(ctx),
  ]);
  return { fees, snapshots, convert, sellQuotes, venueSellQuotes, onrampQuotes, onrampFeesNotKnown, asOf: new Date().toISOString() };
}

export function proposeFeeSchedule(ctx: TradeCtx, body: FeeScheduleSetBody): Promise<Outcome<ActionApproval>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: FEE_SCHEDULE_SET_ACTION_TYPE,
        targetService: FEE_SCHEDULE_TARGET_SERVICE,
        targetId: FEE_SCHEDULE_TARGET_ID,
        expectedVersion: body.expectedVersion,
        payloadHash: feeScheduleSetPayloadHash(body),
        policyVersion: FEE_SCHEDULE_POLICY_VERSION,
      },
      parseApproval,
    ),
  );
}

const parseVersionRow = (raw: unknown): FeeVersionRow | null => parseFeeHistory({ version: '0', history: [raw] })?.history[0] ?? null;

export function writeFeeSchedule(
  ctx: TradeCtx,
  body: FeeScheduleSetBody & { readonly approvalId: string; readonly operationId: string },
): Promise<Outcome<FeeVersionRow>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.fees.set', 'mutation', body, parseVersionRow));
}

export function draftFeeNotice(
  ctx: TradeCtx,
  input: { readonly version: string; readonly effectiveAt: string; readonly title: string; readonly body: string },
): Promise<Outcome<FeeNotice>> {
  const key = createHash('sha256')
    .update(JSON.stringify([ctx.session.userId, input.version, input.effectiveAt, input.title, input.body]))
    .digest('hex')
    .slice(0, 48);
  return edgeCall(
    ctx,
    trpcSpec(
      'notify',
      'notify.draftNotice',
      'mutation',
      { kind: 'fee_change', title: input.title, body: input.body, startsAt: input.effectiveAt, clientRequestId: `fee-notice:${key}` },
      parseFeeNotice,
    ),
  );
}

export async function requestFeeNoticePublish(
  ctx: TradeCtx,
  noticeId: string,
): Promise<Outcome<{ approval: ActionApproval; payloadHash: string }>> {
  const proposal = await edgeCall(ctx, trpcSpec('notify', 'notify.noticeProposal', 'query', { id: noticeId }, parseNoticeProposal));
  if (proposal.kind !== 'ok') return proposal;
  const { actionType, targetService, targetId, expectedVersion, payloadHash } = proposal.data;
  const approval = await edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      { actionType, targetService, targetId, expectedVersion, payloadHash, policyVersion: 'v1' },
      parseApproval,
    ),
  );
  return approval.kind === 'ok' ? ok({ approval: approval.data, payloadHash }, approval.asOf) : approval;
}

export function publishFeeNotice(
  ctx: TradeCtx,
  input: { readonly noticeId: string; readonly approvalId: string; readonly operationId: string },
): Promise<Outcome<FeeNotice>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'notify',
      'notify.publishNotice',
      'mutation',
      {
        id: input.noticeId,
        approvalId: input.approvalId,
        operationId: input.operationId,
        clientRequestId: `fee-notice-publish:${input.approvalId}`,
      },
      parseFeeNotice,
    ),
  );
}

export const readBuilderCaps = (ctx: TradeCtx): Promise<Outcome<BuilderCaps>> =>
  edgeCall(ctx, trpcSpec('trade', 'admin.fees.builderCaps', 'query', undefined, parseBuilderCaps));
