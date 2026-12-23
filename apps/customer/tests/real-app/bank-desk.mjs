import { expect } from './journey.mjs';

// What a walk that reaches the bank's staff side uses: the stack's two TEST founders at the bank's ops and treasury doors.

/** The stack's two TEST founders at the bank's doors, signed in once per journey file on first use. */
export function staffDoors() {
  let staff;
  async function founders() {
    staff ??= (async () => {
      const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
      const ctx = await gates.makeContext({ log: () => {} });
      return { gates, ctx, sessions: await gates.approverSessions(ctx) };
    })();
    return staff;
  }
  /**
   * One treasury door of the bank, approved by the stack's two TEST founders as an owner's change would be. The approval
   * is bound to `fields`, the door's canonical strings; `input` is what the door is sent.
   */
  async function treasury(actionType, procedure, input, fields) {
    const { gates, ctx, sessions } = await founders();
    const approval = await gates.twoPerson(ctx, sessions, {
      actionType,
      targetService: 'svc-bank',
      targetId: actionType,
      expectedVersion: '1',
      payloadHash: gates.bankPayloadHash(actionType, fields),
      policyVersion: gates.MARKERS.policyVersion,
    });
    const res = await ctx.edge.mutate('bank', procedure, { ...input, ...approval }, await sessions.a.treasuryToken());
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    return res.json.result.data;
  }
  /** One card-issuer event through the bank's ops door, approved by two founders as the simulator's stand-in requires. */
  const cardEvent = (actionType, procedure, fields) => treasury(actionType, procedure, fields, fields);
  return { founders, treasury, cardEvent };
}
