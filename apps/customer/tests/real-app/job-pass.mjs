/**
 * A service's signed job door (`POST /internal/jobs/<job>`): runs one whole pass of a job its timer runs, after any pass
 * already running, and answers what that pass did. A step that shows nothing happened, or that a timer's pass acted,
 * asks for the pass here instead of waiting out timer intervals. Only the stack's own signed caller is answered.
 */
let stack;
const stackCtx = () =>
  (stack ??= import('../../../../tooling/scripts/local-test-gates.mjs').then((gates) => gates.makeContext({ log: () => {} })));

/** One pass of `job` on `service`; anything but a 200 fails the step with the answer. */
async function jobPass(service, job) {
  const ctx = await stackCtx();
  const raw = '{}';
  const res = await fetch(`${ctx.url(service)}/internal/jobs/${job}`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
    },
    body: raw,
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await res.json().catch(() => null);
  if (res.status !== 200) throw new Error(`${service} ${job} door refused: ${res.status} ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}

/**
 * One whole pass of svc-trade's grid tick and TWAP scheduler (`bot-pass`): the pass the algo jobs timer would run next.
 * Answers the live grids it ticked and each active TWAP parent's tick result; a parent that is not active is not ticked.
 */
export const botPass = () => jobPass('trade', 'bot-pass');
