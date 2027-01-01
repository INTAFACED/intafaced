import { expect } from './journey.mjs';
import { api } from './stack.mjs';

import { TEST_VENUE, testVenueAt } from './venue.mjs';

// What the venue journeys watch of our own door and ledger: every venue action the page posts to the door, and the
// person's ledger read before and after, to show a venue step posts nothing (the launch money model: the venue holds
// the funds). A file that already holds its own copy keeps it until it is rewritten for another reason.

/** Every door call this page makes, by its path (`prepare`, `submit`, `preview`). */
export function doorCalls(page) {
  const calls = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && path.startsWith('/api/v1/venue/'))
      calls.push({ path: path.slice('/api/v1/venue/'.length), body: r.postDataJSON() });
  });
  return { all: calls, of: (name) => calls.filter((c) => c.path === name) };
}

/** The person's ledger balances, as our ledger answers them. */
export const ledgerView = async (who) => (await api(who)).balances();

// ── the TEST venue read and signed on directly ──

/** One call to the stack's TEST venue that must answer 200; its body. */
export async function venueAt(path, body) {
  return venueAtBase(TEST_VENUE, path, body);
}

/** As `venueAt`, on either TEST venue by its base URL (TEST_VENUE_B for a journey across both). */
export async function venueAtBase(base, path, body) {
  const { status, body: out } = await testVenueAt(base, path, body);
  expect(status, `${path}: ${JSON.stringify(out).slice(0, 300)}`).toBe(200);
  return out;
}

/** The TEST venue's id, name and chain, as it says them (it labels itself TEST). */
export async function venueNow() {
  const v = await venueAt('/venue');
  expect(v.label).toBe('TEST');
  return { id: v.venue.id, name: v.venue.displayName, chainId: v.chainId };
}

/** One action signed by `key` as the owner and sent to the TEST venue itself (setup, never a step's own action), and what it said. */
export async function saidOnVenue(venue, key, intent) {
  const owner = key.address.toLowerCase();
  const account = { venueId: venue.id, owner, subAccount: null };
  const prepared = await venueAt('/prepare', { account, signer: { role: 'owner', address: owner }, intent });
  const t = prepared.typedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return venueAt('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } });
}

/** The same, where it has to have been taken. */
export async function signedOnVenue(venue, key, intent) {
  const sent = await saidOnVenue(venue, key, intent);
  expect(sent, JSON.stringify(sent).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
  return sent;
}
