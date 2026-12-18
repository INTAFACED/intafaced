import 'server-only';
import { createHash } from 'node:crypto';
import type { ActionApproval } from '@intafaced/contracts';
import { serviceCode } from './approvals';
import { parseApproval } from './approvals-parse';
import {
  parsePauseDesk,
  parsePauseRequest,
  type PauseDeskRead,
  type PauseOp,
  type PauseRequest,
  type PauseScope,
} from './copy-bots-pauses';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';

const COPY_BOTS_PAUSE_ACTION = 'trade.copy_bots_pause';
const COPY_BOTS_RESUME_ACTION = 'trade.copy_bots_resume';
const TARGET_SERVICE = 'svc-trade';
const POLICY_VERSION = 'trade-copy-bots-pause-v1';

export const actionTypeOf = (op: PauseOp) => (op === 'pause' ? COPY_BOTS_PAUSE_ACTION : COPY_BOTS_RESUME_ACTION);
const expectedVersionOf = (op: PauseOp) => (op === 'pause' ? 'running' : 'paused');

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  throw new Error('payload is not JSON');
}

export function pausePayloadHash(input: { requestId: string; op: PauseOp; scope: PauseScope }): string {
  const payload = {
    actionType: actionTypeOf(input.op),
    requestId: input.requestId,
    op: input.op,
    scopeKind: input.scope.kind,
    scopeValue: input.scope.value,
  };
  return `sha256:${createHash('sha256').update(canonicalJson(payload)).digest('hex')}`;
}

function coded<T>(o: Outcome<T>): Outcome<T> {
  if (o.kind !== 'refused') return o;
  const code = serviceCode(o.code, o.message);
  return code === o.code ? o : { ...o, code, message: o.message.replace(/\s*\[[a-z_.]+\]\s*$/, '') };
}

const pauses = <T>(ctx: TradeCtx, proc: string, kind: 'query' | 'mutation', input: unknown, parse: (raw: unknown) => T | null) =>
  edgeCall(ctx, trpcSpec('trade', `copy.ops.pauses.${proc}`, kind, input, parse)).then(coded);

export function readPauseDesk(ctx: TradeCtx): Promise<Outcome<PauseDeskRead>> {
  return pauses(ctx, 'desk', 'query', {}, parsePauseDesk);
}

export function readPauseRequest(ctx: TradeCtx, requestId: string): Promise<Outcome<PauseRequest>> {
  return pauses(ctx, 'request', 'query', { requestId }, parsePauseRequest);
}

export function filePauseApproval(
  ctx: TradeCtx,
  input: { requestId: string; op: PauseOp; scope: PauseScope },
): Promise<Outcome<ActionApproval>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: actionTypeOf(input.op),
        targetService: TARGET_SERVICE,
        targetId: input.requestId,
        expectedVersion: expectedVersionOf(input.op),
        payloadHash: pausePayloadHash(input),
        policyVersion: POLICY_VERSION,
      },
      parseApproval,
    ),
  ).then(coded);
}

export function approvePauseApproval(
  ctx: TradeCtx,
  input: { approvalId: string; expectedPayloadHash: string },
): Promise<Outcome<ActionApproval>> {
  return edgeCall(ctx, trpcSpec('identity', 'actionApproval.approve', 'mutation', input, parseApproval)).then(coded);
}

export function proposePause(
  ctx: TradeCtx,
  input: { requestId: string; op: PauseOp; scope: PauseScope; approvalId: string },
): Promise<Outcome<PauseRequest>> {
  return pauses(ctx, 'propose', 'mutation', input, parsePauseRequest);
}

export function confirmPause(ctx: TradeCtx, input: { requestId: string; operationId: string }): Promise<Outcome<PauseRequest>> {
  return pauses(ctx, 'confirm', 'mutation', input, parsePauseRequest);
}
