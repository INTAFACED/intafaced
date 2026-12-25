// Worker-wide session cache for local-test-gates contexts (approverSessions, operatorSessions).
// Shared across desk.mjs, own-market.mjs, journey.mjs (founders.ops()), and journeys that call approverSessions
// directly, so one Playwright worker signs the founder pair in once instead of once per helper or file (each extra
// sign-in spent a 30-second TOTP step). Kept in this worker's memory only; never written to disk.

let cache = {};

/** Returns `{ gates, ctx }` with a fresh gates context wired to this worker's shared session cache. */
export async function workerGatesContext(opts = {}) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {}, ...opts, shareSessions: true });
  ctx.sessionCache = cache;
  return { gates, ctx };
}

/** Returns `{ gates, ctx, sessions }` backed by this worker's shared approver session cache. */
export async function workerApproverSessions(opts = {}) {
  const { gates, ctx } = await workerGatesContext(opts);
  const sessions = await gates.approverSessions(ctx);
  return { gates, ctx, sessions };
}

/** Drops kept sessions so the next call signs in afresh (for example after identity refuses a stale session). */
export function resetWorkerApprovers() {
  cache = {};
}
