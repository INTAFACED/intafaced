import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import { serviceCode } from './approvals';
import { parseApproval } from './approvals-parse';
import {
  MATCHING_EXPECTED_VERSION,
  MATCHING_POLICY_VERSION,
  MATCHING_TARGET_SERVICE,
  matchingEdgePath,
  matchingIdempotencyKey,
  matchingTargetId,
  checkMatchingRequest,
  type MatchingActionSpec,
} from './matching-controls';
import { matchingPayloadHash } from './matching-hash';
import { refused, type Outcome } from './outcome';
import { parseDetectors, parseSurveillanceCases, type DetectorsView, type SurveillanceCase } from './surveillance-model';

export interface OperationReading {
  readonly count: number;
  readonly errors: number;
  readonly p50Ms: number | null;
  readonly p99Ms: number | null;
  readonly perMinute: string;
}

export const MATCHING_OPERATIONS = ['submit', 'cancel', 'depth'] as const;
export type MatchingOperation = (typeof MATCHING_OPERATIONS)[number];

export interface MatchingHealth {
  readonly venueHalted: boolean;
  readonly restingOrders: number;
  readonly journalRecords: number;
  readonly markets: number | null;
  readonly admission: { readonly open: boolean; readonly reason: string | null } | null;
  readonly holdHalted: readonly string[] | null;
  readonly engineStartedAt: string | null;
  readonly operations: Readonly<Record<MatchingOperation, OperationReading | null>>;
  readonly submitByMarket: Readonly<Record<string, OperationReading>> | null;
  readonly asOf: string;
  readonly ageMs: number;
}

const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const bound = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);

function parseReading(v: unknown): OperationReading | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (!count(r.count) || !count(r.errors) || !bound(r.p50Ms) || !bound(r.p99Ms) || typeof r.perMinute !== 'string') return null;
  return { count: r.count, errors: r.errors, p50Ms: r.p50Ms, p99Ms: r.p99Ms, perMinute: r.perMinute };
}

function parseHealth(raw: unknown): MatchingHealth | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.venueHalted !== 'boolean' || typeof r.restingOrders !== 'number' || typeof r.journalRecords !== 'number') return null;
  if (typeof r.asOf !== 'string' || typeof r.ageMs !== 'number') return null;
  const metrics = r.metrics && typeof r.metrics === 'object' ? (r.metrics as Record<string, unknown>) : null;
  const ops = metrics?.operations && typeof metrics.operations === 'object' ? (metrics.operations as Record<string, unknown>) : {};
  return {
    venueHalted: r.venueHalted,
    restingOrders: r.restingOrders,
    journalRecords: r.journalRecords,
    markets: count(r.markets) ? r.markets : null,
    admission:
      typeof r.admissionOpen === 'boolean' && (r.admissionReason === null || typeof r.admissionReason === 'string')
        ? { open: r.admissionOpen, reason: r.admissionReason }
        : null,
    holdHalted: Array.isArray(r.holdHalted) && r.holdHalted.every((m) => typeof m === 'string') ? (r.holdHalted as string[]) : null,
    engineStartedAt: typeof metrics?.startedAt === 'string' ? metrics.startedAt : null,
    submitByMarket: (() => {
      const raw = metrics?.submitByMarket;
      if (!raw || typeof raw !== 'object') return null;
      const out: Record<string, OperationReading> = {};
      for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        const r = parseReading(v);
        if (r) out[id] = r;
      }
      return out;
    })(),
    operations: {
      submit: parseReading(ops.submit),
      cancel: parseReading(ops.cancel),
      depth: parseReading(ops.depth),
    },
    asOf: r.asOf,
    ageMs: r.ageMs,
  };
}

export const readMatchingHealth = (ctx: TradeCtx): Promise<Outcome<MatchingHealth>> =>
  edgeCall(ctx, { method: 'GET', path: '/admin/trade-ops/matching/health', parse: parseHealth });

const SURVEILLANCE_PAGE = 100;

export interface SurveillanceRead {
  readonly cases: readonly SurveillanceCase[];
  readonly limit: number;
  readonly detectors: DetectorsView | null;
}

export const readSurveillanceCases = (ctx: TradeCtx, limit: number = SURVEILLANCE_PAGE): Promise<Outcome<SurveillanceRead>> =>
  edgeCall(ctx, {
    method: 'GET',
    path: '/admin/trade-ops/surveillance/cases',
    query: { limit },
    parse: (raw) => {
      const cases = raw && typeof raw === 'object' ? parseSurveillanceCases((raw as { cases?: unknown }).cases) : null;
      if (cases === null) return null;
      const upstream = (raw as { upstream?: unknown }).upstream;
      const detectors = upstream && typeof upstream === 'object' ? parseDetectors((upstream as { detectors?: unknown }).detectors) : null;
      return { cases, limit, detectors };
    },
  });

function withServiceCode<T>(o: Outcome<T>): Outcome<T> {
  if (o.kind !== 'refused') return o;
  const code = serviceCode(o.code, o.message);
  return code === o.code ? o : { ...o, code };
}

async function proposeMatchingApproval(
  ctx: TradeCtx,
  action: MatchingActionSpec,
  marketId: string | null,
): Promise<Outcome<ActionApproval>> {
  return withServiceCode(
    await edgeCall(
      ctx,
      trpcSpec(
        'identity',
        'actionApproval.propose',
        'mutation',
        {
          actionType: action.actionType,
          targetService: MATCHING_TARGET_SERVICE,
          targetId: matchingTargetId(action, marketId),
          expectedVersion: MATCHING_EXPECTED_VERSION,
          payloadHash: matchingPayloadHash(action, marketId),
          policyVersion: MATCHING_POLICY_VERSION,
        },
        parseApproval,
      ),
    ),
  );
}

export async function readMatchingApproval(ctx: TradeCtx, approvalId: string): Promise<Outcome<ActionApproval>> {
  return withServiceCode(await edgeCall(ctx, trpcSpec('identity', 'actionApproval.get', 'query', { approvalId }, parseApproval)));
}

export interface MatchingRunResult {
  readonly audit: {
    readonly at: string;
    readonly action: string;
    readonly marketId: string | null;
    readonly requesterId: string;
    readonly approverId: string;
    readonly idempotencyKey: string;
  };
}

function parseRun(raw: unknown): MatchingRunResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { outcome?: unknown; audit?: unknown };
  if (r.outcome !== 'accepted' || !r.audit || typeof r.audit !== 'object') return null;
  const a = r.audit as Record<string, unknown>;
  if (
    typeof a.at !== 'string' ||
    typeof a.action !== 'string' ||
    typeof a.requesterId !== 'string' ||
    typeof a.approverId !== 'string' ||
    typeof a.idempotencyKey !== 'string'
  )
    return null;
  return {
    audit: {
      at: a.at,
      action: a.action,
      marketId: typeof a.marketId === 'string' ? a.marketId : null,
      requesterId: a.requesterId,
      approverId: a.approverId,
      idempotencyKey: a.idempotencyKey,
    },
  };
}

export async function runMatchingControl(
  ctx: TradeCtx,
  action: MatchingActionSpec,
  marketId: string | null,
  approvalId: string,
): Promise<Outcome<MatchingRunResult>> {
  const approval = await readMatchingApproval(ctx, approvalId);
  if (approval.kind !== 'ok') return approval;
  if (approval.data.status !== 'APPROVED') {
    const waiting = approval.data.status === 'PENDING';
    return refused(
      waiting ? 'action_approval.pending' : 'action_approval.not_approved',
      waiting
        ? 'This approval is still waiting for a second operator. Nothing was sent. The second operator approves it with the approval id and the payload hash shown here.'
        : `This approval is ${approval.data.status}, not APPROVED. Nothing was sent.`,
      409,
    );
  }
  return edgeCall(ctx, {
    method: 'POST',
    path: matchingEdgePath(action, marketId),
    body: { idempotencyKey: matchingIdempotencyKey(action, marketId, approvalId), approvalId, operationId: approval.data.operationId },
    parse: parseRun,
  });
}

export async function handleMatchingRequest(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<unknown>> {
  const check = checkMatchingRequest(body);
  if (!check.ok) return refused(check.code, check.message, 400);
  if (check.step === 'propose') return proposeMatchingApproval(ctx, check.action, check.marketId);
  if (check.step === 'status') return readMatchingApproval(ctx, check.approvalId as string);
  return runMatchingControl(ctx, check.action, check.marketId, check.approvalId as string);
}
