import { api } from './stack.mjs';
import { venueBalance, venueRecord } from './venue.mjs';
import { STACK_PORTS } from '../../../../tooling/scripts/local-test-facts.mjs';

/** The TEST partner bank's own record, on loopback (crates/svc-bank/src/partner/record.rs). */
const PARTNER_BOOK = `http://127.0.0.1:${STACK_PORTS.bank}/test-partner`;

/** What the TEST partner's own book says `userId` holds of `assetId` on their main balance there. */
export async function partnerMainBalance(userId, assetId = 'USDT') {
  return (await venueBalance(userId, assetId, PARTNER_BOOK)).total;
}

/** Every move on `userId`'s record at the TEST partner, oldest first, as the partner's own book lists it. */
export async function partnerBookMoves(userId) {
  return (await venueRecord(userId, '/moves', {}, PARTNER_BOOK, null)).value;
}

/**
 * Sets some of `who`'s switches through their own bank API and returns them all, as the partner now behaves. A person
 * with an authenticator app passes `code`, which gives a fresh code for each sign-in, or the `session` they already have.
 */
export async function setPartner(who, change, { code, session: held } = {}) {
  const session = held ?? (await api(who, code ? { totpCode: await code() } : {}));
  const res = await session.post('/api/bank/trpc/testPartner.set', change);
  if (res.status !== 200) throw new Error(`testPartner.set refused: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result.data;
}

/** `who`'s bank money held at the TEST partner from now on (the launch money model: INTAFACED holds no customer money), through their own bank API. */
export async function holdAtPartner(who) {
  const now = await setPartner(who, { custody: 'off' });
  if (now.custody !== 'off') throw new Error(`testPartner.set left ${who.email}'s money off the partner: ${JSON.stringify(now)}`);
  return now;
}

/** TEST money paid in at the partner for `who`, once per `fundId`, through their own bank API; the partner's new balance. */
export async function fundAtPartner(who, fundId, assetId, amount) {
  const session = await api(who);
  const res = await session.post('/api/bank/trpc/testPartner.fund', { fundId, assetId, amount });
  if (res.status !== 200)
    throw new Error(`testPartner.fund ${amount} ${assetId} refused: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result.data;
}
