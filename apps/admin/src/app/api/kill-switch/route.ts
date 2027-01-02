import { moduleDisabledResponse } from '@/lib/modules';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { readKillSwitches, setKillSwitch } from '@/lib/control-plane-client';
import { readConsoleStatus } from '@/lib/console-status';
import { decodeKillExecute } from '@/lib/desk/execute-decode';
import { killRefusalFor, moduleKillBlockedReason } from '@/lib/desk/module-kill-model';
import { explainRefusal } from '@/lib/refusal-copy';
import { handleStep } from '@/lib/desk/step-route';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('killswitches');
  if (disabled) return disabled;
  const founder = await adminBffSession(request);
  if (founder instanceof Response) return founder;
  const state = await readKillSwitches(founder.session);
  return Response.json(state, {
    status: state.status === 'reachable' ? 200 : state.status === 'refused' && state.httpStatus ? state.httpStatus : 503,
  });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('killswitches');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;

  return handleStep(request, session, {
    kinds: ['edge.kill'],
    check(body) {
      if (body.request?.kind !== 'edge.kill') return null;
      const refused = killRefusalFor(body.request.module);
      if (refused) return { refusal: explainRefusal(refused.code, 400, false), status: 409 };
      const blocked = moduleKillBlockedReason(readConsoleStatus());
      if (blocked) return { refusal: { ...explainRefusal('admin.kill_unconfigured', 503, false), body: blocked }, status: 503 };
      return null;
    },
    async execute(req, ids) {
      if (req.kind !== 'edge.kill') return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
      return decodeKillExecute(
        await setKillSwitch(session.session, { module: req.module, disabled: req.disabled, reason: req.reason }, ids),
      );
    },
  });
}
