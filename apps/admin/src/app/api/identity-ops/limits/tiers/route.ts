import { rateTierSetInputSchema } from '@intafaced/contracts/api-rate-limits';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { readAdminJson } from '@/lib/admin-json';
import { AdminSessionError, adminSessionErrorResponse } from '@/lib/founder-session';
import { explainRefusal } from '@/lib/refusal-copy';
import { moduleDisabledResponse } from '@/lib/modules';
import { explainLimitFailure } from '@/lib/identity-ops/limits-refusal';
import { loadRateTiers, setRateTier } from '@/lib/identity-ops/rate-tiers-server';

/**
 * The founders' rate-limit tiers (DV-limits-01, J-developer-18 #1 #2). GET reads the tiers in force, their audit and
 * svc-edge's cost per route. POST sets ONE tier as the signed-in founder: svc-identity takes the founder from the
 * verified session, needs `admin:write` and a second factor, refuses a change that breaks the tiers, and writes one
 * audit entry with the save.
 */

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

const INVALID = {
  ok: false,
  refusal: {
    title: 'That tier was not accepted',
    body: 'A tier names base, sandbox or user, a whole number of tokens and of calls a minute above 0, and a reason of 4 to 500 characters. Nothing was sent.',
    next: 'Fix the fields and try again.',
    code: 'admin.request_invalid',
    changed: 'no',
  },
} as const;

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('identity-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return Response.json(await loadRateTiers(session), { headers: NO_STORE });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('identity-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  let raw: unknown;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error instanceof AdminSessionError ? error : new AdminSessionError('admin.json_required', 400));
  }
  const parsed = rateTierSetInputSchema.safeParse(raw);
  if (!parsed.success) return Response.json(INVALID, { status: 400, headers: NO_STORE });
  const result = await setRateTier(session, parsed.data);
  // The console's own line; svc-identity keeps the audit entry of record.
  console.warn(
    JSON.stringify({
      audit: 'admin.api_rate_tier_set',
      at: new Date().toISOString(),
      founder: session.session.userId,
      tier: parsed.data.tierId,
      outcome: result.kind,
    }),
  );
  if (result.kind === 'ok') {
    const saved = result.data.tiers.find((tier) => tier.id === parsed.data.tierId);
    if (!saved || saved.burst !== parsed.data.burst || saved.refillPerMinute !== parsed.data.refillPerMinute) {
      return Response.json(
        { ok: false, refusal: explainRefusal('admin.ops_invalid_response', 502, true) },
        { status: 502, headers: NO_STORE },
      );
    }
    return Response.json({ ok: true, desk: result.data }, { headers: NO_STORE });
  }
  const status = result.kind === 'forbidden' ? (result.refusal.status === 401 ? 401 : 403) : result.kind === 'refused' ? 409 : 502;
  return Response.json({ ok: false, refusal: explainLimitFailure(result) }, { status, headers: NO_STORE });
}
