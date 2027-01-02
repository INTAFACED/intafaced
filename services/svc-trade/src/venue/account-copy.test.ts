import { expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import { partial } from '@intafaced/service-kit/testing';
import type { AccountCopyMade, UserVenueAccountCopy } from '@intafaced/venue-contracts';
import { accountCopyRouter, CopiesSeen, type AccountCopyDoor, type CopyClosed } from './account-copy.js';

type Venue = Awaited<ReturnType<AccountCopyDoor['venue']>>;

const PERSON = '11111111-1111-4111-8111-1111111111c9';
const OWNER = '0x00000000000000000000000000000000000000F1';
const COPIED = '2026-12-25T00:00:00.000Z';

function desk() {
  let now = partial<UserVenueAccountCopy>({
    stands: '1',
    traded: false,
    copy: null,
    reading: null,
    refused: null,
    paidElsewhere: ['1:0xab:0'],
  });
  const stand = (stands: string, copied: boolean) => {
    const none = {
      there: 0n,
      here: 0n,
      elsewhere: null,
      left: [],
      leftInAll: 0,
      turned: [],
      past: null,
      positions: 0,
      orders: 0,
      coins: 0,
    };
    const copy = {
      ...none,
      address: null,
      at: new Date(COPIED),
      steady: true,
      ordersCut: true as const,
      reading: 'r',
      copiedAt: new Date(COPIED),
    };
    now = { ...now, stands, copy: copied ? partial<AccountCopyMade>(copy) : null };
  };
  const answer = async () => ({ venueId: 'practice', value: now, asOf: new Date(), reportedAt: new Date() });
  const venue = partial<Venue>({
    accountCopy: answer,
    undoCopy: async () => (stand('1', false), answer()),
    copyAccount: async () => (stand('3', true), answer()),
    readForCopy: answer,
  });
  const closed = vi.fn(async (_copy: CopyClosed) => undefined);
  const came = vi.fn(async (_who: { userId: string; owner: string }) => undefined);
  /** A router as the service makes it when it starts. */
  const start = () => {
    const door = partial<AccountCopyDoor>({
      venue: async () => venue,
      account: async (owner: string) => ({ venueId: 'practice', owner, subAccount: null }),
    });
    const principal = partial<NonNullable<Context['principal']>>({ userId: PERSON, scopes: ['trade:read', 'trade:write'], tier: 'basic' });
    return accountCopyRouter(door, new CopiesSeen(closed), came).createCaller({
      principal,
      service: null,
      region: 'XX',
      requestId: 'r',
    } as Context);
  };
  return { start, stand, closed, came };
}

// Catches: "Your stop loss is gone" on the phone of somebody who took another copy, or gave theirs back, after "You can go".
it('ends what was kept for "You can go" when another account takes its place, and not when it is only looked at', async () => {
  const { start, stand, came } = desk();
  stand('2', true);
  const here = start();
  await here.get({ owner: OWNER });
  expect(came).not.toHaveBeenCalled();
  // An untraded copy is replaced by the reading alone.
  await here.read({ owner: OWNER, address: `0x${'b'.repeat(40)}` });
  expect(came).toHaveBeenCalledTimes(1);
  await here.take({ owner: OWNER, reading: 'r', over: null });
  await here.clear({ owner: OWNER, stands: '3', evenTraded: true });
  expect(came).toHaveBeenCalledTimes(3);
  expect(came).toHaveBeenLastCalledWith(expect.objectContaining({ userId: PERSON, owner: OWNER }));
});

// Catches: twenty-nine notices of a copy that stay in the inbox after Clear, also when our service started again while the copy stood, or when the
// message couldn't be sent at that moment.
it('says once that a copy is gone, however it went', async () => {
  const { start, stand, closed } = desk();
  const first = start();
  expect(await first.get({ owner: OWNER })).toMatchObject({ paidElsewhere: ['1:0xab:0'] });
  stand('2', true);
  // Catches: the app never hearing that the exchange named only a part of the orders (#19580).
  expect(await first.get({ owner: OWNER })).toMatchObject({ copy: { ordersCut: true } });
  expect(closed).not.toHaveBeenCalled();

  const later = start();
  closed.mockRejectedValueOnce(new Error('no bus'));
  expect(await later.clear({ owner: OWNER, stands: '2', evenTraded: true })).toMatchObject({ stands: '1', copy: null });
  await later.get({ owner: OWNER });
  await later.get({ owner: OWNER });
  expect(closed).toHaveBeenCalledTimes(2);
  const owner = OWNER.toLowerCase();
  expect(closed).toHaveBeenLastCalledWith(
    expect.objectContaining({ copyKey: `venue-copy:practice:${owner}:-:2`, userId: PERSON, owner, copiedAt: COPIED }),
  );

  // one copy in the place of another
  stand('2', true);
  await start().take({ owner: OWNER, reading: 'r', over: null });
  expect(closed).toHaveBeenCalledTimes(3);
});
