/**
 * The stack's TEST founders' door for a journey file's staff calls: the pair signs in once per file, and each call gets a
 * token minted for it. An operator token lives 300 s (local-test-gates.mjs mintOperatorToken), so a token kept for the
 * whole file is refused once a file runs past five minutes from its first staff call. A step's clean-up runs last, often
 * after a time limit (J-academy-15 #2 takes its TEST seat cap off Foundations in a `finally`), so a refused clean-up
 * leaves a setting behind for every later step and journey on that stack.
 *
 * `door()` resolves to `{ gates, ctx, sessions, token }`; a failed sign-in is not kept, so the next call signs in again.
 */
const loadGates = () => import('../../../../tooling/scripts/local-test-gates.mjs');

export function founderDoor({ gates: load = loadGates } = {}) {
  let signedIn = null;
  return async function door() {
    signedIn ??= (async () => {
      const gates = await load();
      const ctx = await gates.makeContext({ log: () => {} });
      return { gates, ctx, sessions: await gates.approverSessions(ctx) };
    })().catch((error) => {
      signedIn = null;
      throw error;
    });
    const { gates, ctx, sessions } = await signedIn;
    return { gates, ctx, sessions, token: await sessions.a.tradeOpsToken() };
  };
}
