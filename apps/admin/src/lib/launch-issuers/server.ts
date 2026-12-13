import 'server-only';
import {
  type ExecuteFn,
  explainRefusal,
  failureRefusal,
  type FounderCallContext,
  type Part,
  partFrom,
  founderRecordRead,
} from '@/lib/desk';
import {
  createInputFor,
  readEventRow,
  readEvents,
  readIssuer,
  readIssuers,
  readLaunchEventPayload,
  readTrails,
  type LaunchEventRow,
  type LaunchIssuer,
  type LaunchMove,
} from './model';
import {
  TOKEN_LAUNCH_ADMIN_MOVES,
  TOKEN_LAUNCH_ADMIN_ISSUERS,
  TOKEN_LAUNCH_ADMIN_EVENTS,
  TOKEN_LAUNCH_ISSUER_SET,
  TOKEN_LAUNCH_EVENTS_CREATE,
  TOKEN_LAUNCH_EVENTS_MOVE,
} from '@intafaced/contracts/token-launch-procedures';

const LABELS = {
  service: 'svc-token',
  forbiddenMessage: 'svc-token did not accept this founder session for the launch lens (admin:read).',
};
const PAGE = 200;

export interface IssuerLensRead {
  readonly issuers: Part<LaunchIssuer[]>;
  readonly events: Part<LaunchEventRow[]>;
  readonly issuerMoves: Readonly<Record<string, Part<LaunchMove[]>>>;
  readonly eventMoves: Readonly<Record<string, Part<LaunchMove[]>>>;
  readonly more: { readonly issuers: boolean; readonly events: boolean };
  readonly page: number;
  readonly asOf: string;
}

async function trailsOf(
  ctx: FounderCallContext,
  kind: 'issuer' | 'event',
  ids: readonly string[],
): Promise<Record<string, Part<LaunchMove[]>>> {
  const out: Record<string, Part<LaunchMove[]>> = {};
  for (let i = 0; i < ids.length; i += PAGE) {
    const batch = ids.slice(i, i + PAGE);
    const read = partFrom(await founderRecordRead(ctx, TOKEN_LAUNCH_ADMIN_MOVES, { kind, ids: batch }, readTrails), (d) => d, LABELS);
    for (const id of batch) out[id] = read.kind === 'ok' ? { kind: 'ok', data: read.data[id] ?? [] } : read;
  }
  return out;
}

export async function readIssuerLens(ctx: FounderCallContext, options: { trails: boolean } = { trails: true }): Promise<IssuerLensRead> {
  const [issuers, events] = await Promise.all([
    founderRecordRead(ctx, TOKEN_LAUNCH_ADMIN_ISSUERS, { limit: PAGE }, readIssuers),
    founderRecordRead(ctx, TOKEN_LAUNCH_ADMIN_EVENTS, { limit: PAGE }, readEvents),
  ]);
  const issuerPart = partFrom(issuers, (d) => d, LABELS);
  const eventPart = partFrom(events, (d) => d, LABELS);
  const [issuerMoves, eventMoves] = options.trails
    ? await Promise.all([
        trailsOf(ctx, 'issuer', issuerPart.kind === 'ok' ? issuerPart.data.map((i) => i.id) : []),
        trailsOf(ctx, 'event', eventPart.kind === 'ok' ? eventPart.data.map((e) => e.id) : []),
      ])
    : [{}, {}];
  return {
    issuers: issuerPart,
    events: eventPart,
    issuerMoves,
    eventMoves,
    more: {
      issuers: issuerPart.kind === 'ok' && issuerPart.data.length === PAGE,
      events: eventPart.kind === 'ok' && eventPart.data.length === PAGE,
    },
    page: PAGE,
    asOf: new Date().toISOString(),
  };
}

export function launchLensExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request, ids) => {
    const approval = { approvalId: ids.approvalId, operationId: ids.operationId };
    if (request.kind === 'token.launch.issuer.set') {
      const result = await founderRecordRead(
        ctx,
        TOKEN_LAUNCH_ISSUER_SET,
        { id: request.issuerId, name: request.name, state: request.state, expectedRevision: Number(request.revision), ...approval },
        readIssuer,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-token', 'token', result);
      if (result.data.id !== request.issuerId || result.data.state !== request.state)
        return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
      return { ok: true, detail: `Issuer ${result.data.id} is ${result.data.state}, at revision ${result.data.revision}.` };
    }
    if (request.kind === 'token.launch.event.create') {
      const payload = readLaunchEventPayload(request.event);
      if (!payload) return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
      const result = await founderRecordRead(ctx, TOKEN_LAUNCH_EVENTS_CREATE, { ...createInputFor(payload), ...approval }, readCreated);
      if (result.kind !== 'ok') return failureRefusal('svc-token', 'token', result);
      if (result.data.id !== payload.id) return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
      return { ok: true, detail: `Launch ${result.data.id} is saved as a ${result.data.status}, at revision ${result.data.revision}.` };
    }
    if (request.kind === 'token.launch.event.move') {
      const result = await founderRecordRead(
        ctx,
        TOKEN_LAUNCH_EVENTS_MOVE,
        { id: request.eventId, to: request.to, expectedRevision: Number(request.revision), ...approval },
        readEventRow,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-token', 'token', result);
      if (result.data.id !== request.eventId) return { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) };
      return { ok: true, detail: `Launch ${result.data.id} is ${result.data.status}, at revision ${result.data.revision}.` };
    }
    return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
  };
}

function readCreated(raw: unknown): { id: string; status: string; revision: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.status === 'string' && Number.isInteger(r.revision)
    ? { id: r.id, status: r.status, revision: r.revision as number }
    : null;
}
