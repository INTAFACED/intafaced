/** Naming us as the one who brought somebody to the exchange: only ours, only their own yes, once, and no answer that gets lost names anybody twice. */
import { beforeEach, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenue, VenueIntent } from '@intafaced/venue-contracts';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import type { TestVenueTypedData } from '@intafaced/venue-sim';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { parseReferralCode, UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const NOW = new Date('2026-12-31T12:00:00.000Z');
const USER = '11111111-1111-4111-8111-1111111110ef';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333330ef',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW.getTime() + 6_000_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet referral')));
const owner = wallet.address.toLowerCase();
const account = { venueId: 'practice', owner, subAccount: null };
const OURS: VenueIntent = { kind: 'set_referrer', code: 'OURS' };

let practice: PracticeVenue;
let made = 0;
const doorWith = (referralCode: string | null, venue: UserVenue = practice) =>
  new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: null,
    referralCode,
    slippageCapBps: null,
    now: () => NOW,
    listings: new StoreVenueRoutingGate(new MemoryVenueListingStore()),
  });
const press = async (door: UserVenueDoor, intent: VenueIntent, role: 'owner' | 'agent' = 'owner') => {
  const actionKey = `referrer:${owner}:${(made += 1)}`;
  const { prepared } = await door.prepare(principal, { owner, signer: { role, address: owner }, intent, actionKey });
  const signature = await wallet.signTypedData(prepared.typedData as TestVenueTypedData);
  const send = async () => (await door.submit(principal, actionKey, { digest: prepared.digest, signature, signedBy: owner })).outcome;
  return { first: await send(), again: send };
};
const named = async () => (await practice.referral(account)).value.referredBy?.code ?? null;

beforeEach(() => {
  practice = new PracticeVenue({
    id: 'practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit: null,
    clock: () => NOW,
    store: new PracticeStore(':memory:'),
    markets: [],
    start: parseAmount('1000'),
    lends: false,
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: async () => [],
      wideBook: async ({ coin }) => ({ coin, timeMs: NOW.getTime(), bids: [], asks: [] }),
    },
  });
});

// Catches: somebody named by us under another code than ours, or by a page that asks although nobody set one.
it('names nobody but us, and nobody at all while no referral is set', async () => {
  const door = doorWith('OURS');
  await expect(press(door, { kind: 'set_referrer', code: 'SOMEBODY' })).rejects.toThrow('the referral to name is ours');
  await expect(press(door, OURS, 'agent')).rejects.toThrow();
  await expect(press(doorWith(null), OURS)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  await expect(doorWith(null).referral(account)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  expect([await doorWith(null).status(), await door.status()]).toMatchObject([{ referralCode: null }, { referralCode: 'OURS' }]);
  expect(await named()).toBeNull();
});

it('is done once: the same yes sent again changes nothing, and a second one is refused', async () => {
  const door = doorWith('OURS');
  const { first, again } = await press(door, OURS);
  expect(first).toMatchObject({ definite: true, accepted: true });
  expect(await named()).toBe('OURS');
  expect(await again()).toMatchObject({ definite: true, accepted: true });
  await expect(press(door, OURS)).rejects.toMatchObject({ refusal: { code: 'venue_rejected' } });
  expect((await door.referral(account)).value.referredBy).toMatchObject({ code: 'OURS' });
});

// Catches: a yes whose answer got lost told as a no, so that the person is asked again for what already stands.
it('an answer that gets lost leaves what the exchange did to be read there', async () => {
  const loses = new Proxy(practice as UserVenue, {
    get: (venue, name) => {
      const own = Reflect.get(venue, name) as unknown;
      if (name === 'submit')
        return async (...sent: Parameters<UserVenue['submit']>) => {
          await venue.submit(...sent);
          return { definite: false, reason: 'connection_lost' };
        };
      return typeof own === 'function' ? (own as () => unknown).bind(venue) : own;
    },
  });
  const door = doorWith('OURS', loses);
  expect((await press(door, OURS)).first).toMatchObject({ definite: false });
  expect((await door.referral(account)).value.referredBy).toMatchObject({ code: 'OURS' });
});

it('takes a code as the exchange writes one, and refuses to start with anything else', () => {
  expect([parseReferralCode(undefined), parseReferralCode(' '), parseReferralCode(' OURS1 ')]).toEqual([null, null, 'OURS1']);
  for (const wrong of ['two words', 'a-b', 'A'.repeat(21)])
    expect(() => parseReferralCode(wrong)).toThrow('TRADE_USER_VENUE_REFERRAL_CODE');
});
