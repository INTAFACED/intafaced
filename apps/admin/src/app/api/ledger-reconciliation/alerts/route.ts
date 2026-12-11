import { opsAlertResolveInputSchema } from '@intafaced/contracts/ops-reconciliation-alerts';
import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { readAdminJson } from '@/lib/admin-json';
import { AdminSessionError, adminSessionErrorResponse } from '@/lib/founder-session';
import { founderRecordCall, type FounderCallContext, type FounderCallResult } from '@/lib/desk/founder-call';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { OPS_ALERTS_ACKNOWLEDGE, OPS_ALERTS_SNOOZE, OPS_ALERTS_UNSNOOZE } from '@intafaced/contracts/ops-alerts-procedures';
import { UUID, alertKey, refusalWords, txIdsFrom, type AlertAction } from '@/lib/recon-alerts/model';
import { alertWritesParked, resolveAlert } from '@/lib/recon-alerts/treasury';

/**
 * Reconciliation alert writes as the signed-in founder (svc-ops `alerts.acknowledge|snooze|unsnooze`, OPS-reconciliation-03),
 * and resolving with corrective ledger transactions (`alerts.resolve`, OPS-reconciliation-04), which goes on the treasury
 * transport and only while the signed-in founder holds that credential.
 * The key is a business key built here from the move, the alert, the version the founder saw and the founder's own user id,
 * so a retry returns the stored result and two founders acting at once never share a key: svc-ops lets one win and refuses
 * the other with `ops.alert_state_illegal`. A reply that never arrived is reported as unknown and never sent again on its own.
 */

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;
const answer = (payload: Record<string, unknown>, status: number): Response => Response.json(payload, { status, headers: NO_STORE });

/** A non-resolve change, sent through its record; `resolve` goes through treasury (`resolveAlert`). */
type Send = (ctx: FounderCallContext) => Promise<FounderCallResult<ProcedureOutput<typeof OPS_ALERTS_ACKNOWLEDGE>>>;

/** A typed time with no offset is read as UTC, as the form says, never in the server's own zone. */
function utcIso(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') return '';
  const text = raw.trim();
  const at = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
  return Number.isNaN(at) ? '' : new Date(at).toISOString();
}

function parseBody(raw: Record<string, unknown>, userId: string): { action: AlertAction; input: unknown; send?: Send } | null {
  const action = raw.action;
  if (action !== 'acknowledge' && action !== 'snooze' && action !== 'unsnooze' && action !== 'resolve') return null;
  if (typeof raw.alertId !== 'string' || !UUID.test(raw.alertId)) return null;
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return null;
  const alertId = raw.alertId.toLowerCase();
  const idempotencyKey = alertKey(action, alertId, raw.version, userId);
  if (action === 'resolve') {
    const note = typeof raw.note === 'string' ? raw.note.trim() : '';
    const parsed = opsAlertResolveInputSchema.safeParse({
      alertId,
      correctiveTxIds: typeof raw.txIds === 'string' ? txIdsFrom(raw.txIds) : [],
      ...(note ? { note } : {}),
      idempotencyKey,
    });
    return parsed.success ? { action, input: parsed.data } : null;
  }
  if (action === 'acknowledge') {
    const parsed = OPS_ALERTS_ACKNOWLEDGE.input.safeParse({ alertId, note: typeof raw.note === 'string' ? raw.note : '', idempotencyKey });
    return parsed.success
      ? { action, input: parsed.data, send: (ctx) => founderRecordCall(ctx, OPS_ALERTS_ACKNOWLEDGE, parsed.data) }
      : null;
  }
  if (action === 'snooze') {
    const parsed = OPS_ALERTS_SNOOZE.input.safeParse({
      alertId,
      endsAt: utcIso(raw.endsAt),
      ...(typeof raw.reason === 'string' && raw.reason.trim() ? { reason: raw.reason.trim() } : {}),
      idempotencyKey,
    });
    return parsed.success ? { action, input: parsed.data, send: (ctx) => founderRecordCall(ctx, OPS_ALERTS_SNOOZE, parsed.data) } : null;
  }
  const parsed = OPS_ALERTS_UNSNOOZE.input.safeParse({ alertId, idempotencyKey });
  return parsed.success ? { action, input: parsed.data, send: (ctx) => founderRecordCall(ctx, OPS_ALERTS_UNSNOOZE, parsed.data) } : null;
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('ledger');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  let raw: Record<string, unknown>;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error instanceof AdminSessionError ? error : new AdminSessionError('admin.json_required', 400));
  }
  const body = parseBody(raw, session.session.userId);
  if (!body)
    return answer(
      {
        ok: false,
        code: 'admin.alert_input',
        message:
          raw.action === 'resolve'
            ? 'Give 1 to 20 corrective transaction ids from the ledger, separated by commas or spaces. Nothing was sent.'
            : 'That alert request is not one this console sends.',
      },
      400,
    );

  if (body.action === 'resolve') {
    const parked = alertWritesParked(session);
    if (parked) return answer({ ok: false, code: parked.code, message: parked.title, detail: parked.body }, 409);
  }
  const result = body.send ? await body.send(session) : await resolveAlert(session, opsAlertResolveInputSchema.parse(body.input));
  switch (result.kind) {
    case 'ok':
      if (result.data.alert.id !== (body.input as { alertId: string }).alertId)
        return answer({ ok: false, unknown: true, message: 'svc-ops answered for a different alert. Reload to see what was stored.' }, 502);
      return answer({ ok: true, alert: result.data.alert }, 200);
    case 'forbidden':
      return answer(
        {
          ok: false,
          code: result.refusal.code,
          message:
            refusalWords(result.refusal.code) ??
            (body.action === 'resolve'
              ? 'svc-ops did not accept the treasury credential for that. It needs admin:treasury.'
              : 'svc-ops did not accept this session for that. It needs admin:write and a second factor.'),
        },
        403,
      );
    case 'refused':
      // svc-ops's own message names, for a lost race, who moved the alert first and when.
      return answer(
        {
          ok: false,
          code: result.refusal.code,
          message: refusalWords(result.refusal.code) ?? 'svc-ops refused this.',
          detail: result.refusal.message,
        },
        409,
      );
    case 'not_built':
      return answer({ ok: false, code: 'not_built', message: 'svc-ops has not switched this on for this deployment.' }, 501);
    case 'invalid':
      return answer(
        { ok: false, unknown: true, message: 'svc-ops answered in a shape this console does not read. Reload to see what was stored.' },
        502,
      );
    case 'unavailable':
      return answer(
        result.uncertain
          ? { ok: false, unknown: true, message: 'svc-ops did not answer, so the outcome is unknown. Reload to see what was stored.' }
          : { ok: false, message: 'svc-ops did not answer. Nothing was changed.' },
        503,
      );
  }
}
