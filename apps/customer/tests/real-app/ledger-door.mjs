import { expect } from './journey.mjs';

// svc-ledger's own operator door, read as the stack's TEST founder with admin:treasury reads it, for a journey that shows
// what our ledger posted under one business key (`/operator/trace?businessKey=...`).

/**
 * A door whose sign-in is opened once, on its first read, and whose token is minted afresh for every read: a minted
 * token lives 300 s (local-test-gates.mjs mintOperatorToken), and a journey that reads at its start and again minutes
 * later outlived one kept for the whole file (J-derivatives-26 #6: 401 token.expired, intafaced#13562).
 * `open` answers `{ url, token }`: the ledger's address and a function minting a fresh token.
 */
export function ledgerDoor(open) {
  let door;
  return async function read(path) {
    door ??= open();
    const { url, token } = await door;
    const res = await fetch(`${url}${path}`, { headers: { authorization: `Bearer ${await token()}` } });
    const text = await res.text();
    expect(res.status, text.slice(0, 300)).toBe(200);
    return JSON.parse(text);
  };
}

/** One read of the ledger's operator door that must answer 200; its JSON body. */
export const ledgerRead = ledgerDoor(async () => {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const sessions = await gates.approverSessions(ctx);
  return { url: ctx.url('ledger'), token: () => sessions.a.treasuryToken() };
});
