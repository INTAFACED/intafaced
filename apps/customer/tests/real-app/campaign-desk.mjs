import { expect } from './journey.mjs';

// What a campaigns journey shares with the desk: the two TEST operators and the reward pot they fund. The parts that
// hold a file's own state are made per file (`operatorPair()`).

/** A campaigns reply's row, or a refusal that names the call and the answer. */
export const data = (res, what) => {
  const row = res.json?.result?.data;
  if (!row) throw new Error(`${what} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return row;
};

/** The stack's two TEST operators (A asks, B approves), made once per journey file on first use. */
export function operatorPair() {
  let gates;
  let ctx;
  let pair;
  return async function operators() {
    gates ??= await import('../../../../tooling/scripts/local-test-gates.mjs');
    ctx ??= await gates.makeContext({ log: () => {} });
    pair ??= await gates.approverSessions(ctx);
    return { ctx, pair };
  };
}

/** The operators' reward pot: A asks for `amount` of `asset`, B approves, and it posts. */
export function potFunding(operators, asset) {
  async function fundPot(reference, amount) {
    const { ctx, pair } = await operators();
    const a = await pair.a.campaignsOpsToken();
    const b = await pair.b.campaignsOpsToken();
    data(
      await ctx.edge.mutate('campaigns', 'ops.pot.request', { reference, sourceModule: 'builder', asset, amount }, a),
      'ops.pot.request',
    );
    const funded = data(await ctx.edge.mutate('campaigns', 'ops.pot.approve', { reference }, b), 'ops.pot.approve');
    expect(funded.state, JSON.stringify(funded)).toBe('posted');
  }
  /** Funds the pot once the builder fees it draws on have arrived, asking again until it posts. */
  async function fundPotFromFees(reference, amount) {
    await expect
      .poll(
        async () => {
          try {
            await fundPot(`${reference}-${Date.now().toString(36)}`, amount);
            return 'posted';
          } catch (err) {
            return String(err).slice(0, 200);
          }
        },
        { timeout: 90_000, intervals: [5_000] },
      )
      .toBe('posted');
  }
  return { fundPot, fundPotFromFees };
}
