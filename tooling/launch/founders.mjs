// The founders' first hour on a machine that has never run: each opens their account with a one-time invitation and turns on an
// authenticator, the machine is told who they are, and together they say which markets we offer. Everything goes through the doors
// their console uses. Until this is done a customer finds no market at all.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { totpNow } from '../scripts/local-founder-seed.mjs';
import { keep } from './logs.mjs';
import { Person, post } from './person.mjs';
import { ROOT, exchange, onHost, pause } from './stack.mjs';

const nextCode = () => pause((Math.floor(Date.now() / 30_000) + 1) * 30_000 + 500 - Date.now());
/** What both consoles and svc-trade make a hash of (services/svc-trade/src/admin/common.ts): the keys in order, no spaces. */
const hashOf = (body) =>
  `sha256:${createHash('sha256')
    .update(JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1)))))
    .digest('hex')}`;

/** From the sheet the host command has written for the two founders. */
const invitations = () =>
  readFileSync(`${ROOT}/.env.d/recovery-sheet.txt`, 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/.test(line));

export async function foundersOpen({ symbols, note }) {
  const from = Date.now();
  const founders = invitations().map((invite, i) => Object.assign(new Person(`founder${i}`), { invite }));
  const identity = (who, what, input) => who.must('POST', `/api/identity/trpc/${what}`, input);
  for (const [i, who] of founders.entries()) {
    const { invite, email, password } = who;
    const made = await identity(who, 'auth.registerFounder', { invite, handle: `rehearsal_founder_${i}`, email, password });
    Object.assign(who, { token: made.accessToken, userId: made.userId });
    who.authenticator = (await identity(who, 'totp.enrol', {})).secret;
    keep('the secret of an authenticator', who.authenticator);
    keep('an invitation of a founder', invite);
    await identity(who, 'totp.confirm', { secret: who.authenticator, code: totpNow(who.authenticator) });
  }
  if (founders.length !== 2 || !onHost('founders').ok) throw new Error('the machine does not know its two founders');
  await nextCode(); // a code works once, and each founder has just used one
  for (const who of founders) {
    const { email: identifier, password, authenticator } = who;
    who.token = (await identity(who, 'auth.login', { identifier, password, totpCode: totpNow(authenticator) })).accessToken;
  }
  // With what the host takes when its owner says nothing: how long the code works and how often one may ask isn't asked of them.
  for (const who of founders) {
    await identity(who, 'auth.requestEmailConfirmation', {});
    await identity(who, 'auth.confirmEmailCode', { code: (await post(who.email)).code });
    const { emailVerified } = await who.must('GET', '/api/identity/trpc/me');
    if (emailVerified !== true) throw new Error(`${who.email} is not confirmed after its code was taken`);
  }
  note('both founders confirmed their e-mail address with the code from their post box');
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
  return founders;
}
