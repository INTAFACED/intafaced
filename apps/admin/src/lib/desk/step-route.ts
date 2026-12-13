import 'server-only';
import { readAdminJson } from '@/lib/admin-json';
import { AdminSessionError, adminSessionErrorResponse } from '@/lib/founder-session';
import { auditLine, parseStepBody, runStep, type ExecuteFn, type StepBody, type StepReply } from './approval-steps';
import type { FounderCallContext } from './founder-call';
import { explainRefusal, type RefusalView } from '../refusal-copy';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export function stepResponse(reply: StepReply): Response {
  const status = reply.ok ? 200 : reply.refusal.changed === 'unknown' ? 502 : 409;
  return Response.json(reply, { status, headers: NO_STORE });
}

export function refusalResponse(step: StepBody['step'], refusal: RefusalView, status: number): Response {
  return Response.json({ ok: false, step, refusal }, { status, headers: NO_STORE });
}

export interface StepRouteOptions {
  readonly kinds: readonly string[];
  readonly check: (body: StepBody) => { refusal: RefusalView; status: number } | null;
  readonly execute: ExecuteFn;
}

export async function handleStep(request: Request, ctx: FounderCallContext, options: StepRouteOptions): Promise<Response> {
  let raw: Record<string, unknown>;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error instanceof AdminSessionError ? error : new AdminSessionError('admin.json_required', 400));
  }
  const parsed = parseStepBody(raw);
  if (!parsed.ok) {
    return Response.json(
      {
        ok: false,
        step: typeof raw.step === 'string' ? raw.step : null,
        refusal: {
          title: 'That request was not accepted',
          body: parsed.error,
          next: 'Nothing was sent. Check the fields and try again.',
          code: 'admin.request_invalid',
          changed: 'no',
        } satisfies RefusalView,
      },
      { status: 400, headers: NO_STORE },
    );
  }
  const body = parsed.body;
  if (body.request && !options.kinds.includes(body.request.kind)) {
    return refusalResponse(body.step, explainRefusal('admin.request_invalid', 400, false), 400);
  }
  if ((body.step === 'reject' || body.step === 'revoke') && body.request === null) {
    return refusalResponse(body.step, explainRefusal('admin.request_invalid', 400, false), 400);
  }
  if (body.step !== 'reject' && body.step !== 'revoke') {
    const blocked = options.check(body);
    if (blocked) return refusalResponse(body.step, blocked.refusal, blocked.status);
  }
  const reply = await runStep(ctx, body, options.execute);
  console.warn(auditLine(ctx, body, reply));
  return stepResponse(reply);
}
