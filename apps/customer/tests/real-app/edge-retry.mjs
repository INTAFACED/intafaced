import { sleep } from '@intafaced/contracts/sleep';

/**
 * Edge refuses a request 503 `edge.authority_unavailable` with `retry-after` when it could not read the caller's
 * identity in time (services/svc-edge/src/index.ts), and forwards nothing: no service saw the request, so sending it
 * again doubles nothing, for a write too. A stalled CI runner makes that read miss its 3 s cap (an 11.7 s stall refused
 * J-cex-spot-17 #1's venue preview). A journey's call does what the refusal asks, the way a client should:
 * waits the seconds it names and sends the same request again, up to `tries` sends in all. Any other answer, and the
 * last refusal, comes back as it is.
 */
const EDGE_AUTHORITY_UNAVAILABLE = 'edge.authority_unavailable';

/** The seconds Edge's refusal asks the caller to wait, 1 when it names none, never more than 5. */
function retryAfterMs(res) {
  const s = Number(res.retryAfter);
  return Math.min(Number.isFinite(s) && s > 0 ? s : 1, 5) * 1000;
}

/**
 * `send()` answers `{ status, body, retryAfter }`; the answer once Edge has read the caller's identity, or Edge's last
 * refusal after `tries` sends, as `{ status, body }` (the shape `json()` gives).
 */
export async function untilEdgeAnswers(send, { tries = 4, wait = sleep } = {}) {
  let res = await send();
  for (let n = 1; n < tries && res.status === 503 && res.body?.code === EDGE_AUTHORITY_UNAVAILABLE; n++) {
    await wait(retryAfterMs(res));
    res = await send();
  }
  const { retryAfter: _, ...answer } = res;
  return answer;
}
