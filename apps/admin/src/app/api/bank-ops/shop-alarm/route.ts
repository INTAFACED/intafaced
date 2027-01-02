import { BANK_OPS_SETTLE_SHOP_ALARM } from '@intafaced/contracts/bank-ops-procedures';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { readAdminJson } from '@/lib/admin-json';
import { founderRecordCall, type FounderCallFailure } from '@/lib/desk';
import { adminSessionErrorResponse } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';

export const dynamic = 'force-dynamic';

const answer = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const lost = 'svc-bank did not answer. Refresh to see what stands there now. Pressing again does no harm.';

function refusal(failure: FounderCallFailure<unknown>): Response {
  switch (failure.kind) {
    case 'forbidden':
      return answer(
        { ok: false, message: 'Your sign-in may not settle alarms: it needs the permission admin:write. Nothing was changed.' },
        403,
      );
    case 'refused':
      return answer({ ok: false, message: failure.refusal.message || 'svc-bank refused this. Nothing was changed.' }, 409);
    case 'not_built':
      return answer({ ok: false, message: 'svc-bank does not have this yet. Nothing was changed.' }, 501);
    default:
      return answer({ ok: false, message: lost }, 502);
  }
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('bank-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  let raw: Record<string, unknown>;
  try {
    raw = await readAdminJson(request);
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
  const input = BANK_OPS_SETTLE_SHOP_ALARM.input.safeParse(raw);
  if (!input.success) return answer({ ok: false, message: 'Say in 12 to 500 characters why. Nothing was changed.' }, 400);
  const result = await founderRecordCall(session, BANK_OPS_SETTLE_SHOP_ALARM, input.data);
  return result.kind === 'ok' ? answer({ ok: true }, 200) : refusal(result);
}
