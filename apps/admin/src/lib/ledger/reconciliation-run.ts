import { codeInText, explainRefusal, isKnownCode, type RefusalView } from '@/lib/refusal-copy';
import { upstreamCodeOf } from '@/lib/founder-session';
import type { ExecuteReply } from '@/lib/approval-types';
import { RECONCILIATION_LIFECYCLE_MOVES, type ReconciliationLifecycle } from '@intafaced/contracts/ledger-reconciliation';
import { STATE_LABELS, describeRun, parseControlRun, parseControlView } from './reconciliation';

export type RunAnswer =
  | { readonly reached: true; readonly status: number; readonly body: unknown }
  | { readonly reached: false; readonly sent: true; readonly detail: string }
  | { readonly reached: false; readonly sent: false; readonly detail: string; readonly refusal: RefusalView; readonly status: number };

export function decodeLifecycleExecute(answer: RunAnswer, controlId: string, lifecycle: ReconciliationLifecycle): ExecuteReply {
  if (answer.reached && answer.status >= 200 && answer.status < 300) {
    const control = parseControlView(answer.body);
    const to = RECONCILIATION_LIFECYCLE_MOVES[lifecycle].to;
    if (control && control.id === controlId && control.state === to)
      return { ok: true, detail: `Control ${controlId} is ${STATE_LABELS[to].toLowerCase()} at version ${control.version}.` };
    return { ok: false, refusal: explainRefusal(null, 502, true) };
  }
  return refusalOf(answer);
}

export function decodeRunExecute(answer: RunAnswer, controlId: string): ExecuteReply {
  if (answer.reached && answer.status >= 200 && answer.status < 300) {
    const run = parseControlRun(answer.body);
    if (run && run.controlId === controlId) return { ok: true, detail: describeRun(run) };
    return { ok: false, refusal: explainRefusal(null, 502, true) };
  }
  return refusalOf(answer);
}

function refusalOf(answer: RunAnswer): ExecuteReply {
  if (!answer.reached) {
    return answer.sent ? { ok: false, refusal: explainRefusal(null, 0, true) } : { ok: false, refusal: answer.refusal };
  }
  const message = answer.body && typeof answer.body === 'object' ? (answer.body as Record<string, unknown>).message : null;
  const code = codeInText(typeof message === 'string' ? message : null) ?? upstreamCodeOf(answer.body);
  return { ok: false, refusal: explainRefusal(code, answer.status, isKnownCode(code) ? false : answer.status >= 500) };
}
