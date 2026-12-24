// The founders' first hour on a machine that has never run: each opens their account with a one-time invitation and turns on an
// authenticator, the machine is told who they are, and together they say which markets we offer. Everything goes through the doors
// their console uses. Until this is done a customer finds no market at all.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { generateInvites, totpNow } from '../scripts/local-founder-seed.mjs';
import { Person } from './person.mjs';
import { ROOT, compose, exchange, healthy, pause } from './stack.mjs';

const SLOTS = ['IDENTITY_FOUNDER_NITRO_USER_ID', 'IDENTITY_FOUNDER_PHANTOM_USER_ID'];
const nextCode = () => pause((Math.floor(Date.now() / 30_000) + 1) * 30_000 + 500 - Date.now());
/** What both consoles and svc-trade make a hash of (services/svc-trade/src/admin/common.ts): the keys in order, no spaces. */
const hashOf = (body) =>
  `sha256:${createHash('sha256')
    .update(JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1)))))
    .digest('hex')}`;

/** The invitations go into the settings before the first start; only their hashes do. */
export function invited({ env, own }) {
  const { codes, hashes, expiresAt } = generateInvites();
  Object.assign(env, { IDENTITY_FOUNDER_INVITE_HASHES: hashes.join(','), IDENTITY_FOUNDER_INVITE_EXPIRES_AT: expiresAt });
  Object.assign(own['svc-identity'], {
    IDENTITY_FOUNDER_SESSION_SCOPES: 'admin:read,admin:write',
    IDENTITY_ACTION_APPROVAL_TTL_SECONDS: '3600',
  });
  return codes;
}

export async function foundersOpen({ codes, symbols, note }) {
  const from = Date.now();
  const founders = codes.map((invite, i) => Object.assign(new Person(`founder${i}`), { invite }));
  const identity = (who, what, input) => who.must('POST', `/api/identity/trpc/${what}`, input);
  for (const [i, who] of founders.entries()) {
    const { invite, email, password } = who;
    const made = await identity(who, 'auth.registerFounder', { invite, handle: `rehearsal_founder_${i}`, email, password });
    Object.assign(who, { token: made.accessToken, userId: made.userId });
    who.authenticator = (await identity(who, 'totp.enrol', {})).secret;
    await identity(who, 'totp.confirm', { secret: who.authenticator, code: totpNow(who.authenticator) });
  }
  appendFileSync(`${ROOT}/.env`, founders.map((who, i) => `${SLOTS[i]}=${who.userId}\n`).join(''));
  compose(['up', '-d', '--no-build', '--no-deps', 'svc-identity'], { quiet: true });
  const broken = await healthy(['svc-identity']);
  if (broken.length) throw new Error(`sign-in does not start with the two founders named: ${JSON.stringify(broken)}`);
  await nextCode(); // a code works once, and each founder has just used one
  for (const who of founders) {
    const { email: identifier, password, authenticator } = who;
    who.token = (await identity(who, 'auth.login', { identifier, password, totpCode: totpNow(authenticator) })).accessToken;
  }
  const [asks, agrees] = founders;
  const { venue } = await exchange('/venue');
  const began = Date.now();
  for (const symbol of symbols) {
    const change = {
      venueId: venue.id,
      symbol,
      opensAt: new Date(began - 60_000).toISOString(),
      expectedVersion: '0',
      reason: 'the first markets of the launch',
    };
    const actionType = 'trade.venue_listing_set';
    const payloadHash = hashOf({ actionType, ...change });
    const { approvalId, operationId } = await identity(asks, 'actionApproval.propose', {
      actionType,
      targetService: 'svc-trade',
      targetId: `venue-listing:${venue.id}:${symbol}`,
      expectedVersion: '0',
      payloadHash,
      policyVersion: 'trade-venue-markets-v1',
    });
    await identity(agrees, 'actionApproval.approve', { approvalId, expectedPayloadHash: payloadHash });
    const { venueId: _, ...input } = change;
    await asks.must('POST', '/api/trade/trpc/admin.venueMarkets.listingSet', { ...input, approvalId, operationId });
  }
  note(
    `two founders opened their accounts on the empty machine and offered ${symbols.length} markets, one approval each, in ${Math.round((Date.now() - from) / 1000)} s; before that there is no market for anybody`,
  );
}
