import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type MaybeKnown, type VenueRefusalCode } from '@intafaced/venue-contracts';
import { InMemoryProfitLockStore, type ProfitLockOffer } from './profit-lock-store.js';
import { VenueProfitLocks, startOfUtcWeek, type ProfitLockNotices } from './profit-lock.js';

// J-wallet-26 in svc-trade: the weekly Profit lock on the person's own venue account, on a TEST venue figure set held in
// memory. Nothing is sent to the venue from here and nothing is posted; every figure is TEST. One offer and one message
// per week; a share above what the venue lets the account withdraw is cut to it; a venue read that fails is named and
// makes no offer; a closed offer stays closed; a signed one is read from the door's own record by its key.

const a = parseAmount;
const OWNER = '0x1111111111111111111111111111111111111111';
const COLD = '0x52908400098527886e0f7030069857d2e4169ee7';
const OURS = '0x00000000000000000000000000000000000000b3';
const VENUE = 'test-venue-sim';
const person = { userId: '00000000-0000-4000-8000-000000000001' } as Principal;

class Notices implements ProfitLockNotices {
  readonly sent: ProfitLockOffer[] = [];
  down = false;
  async publish(o: ProfitLockOffer) {
    if (this.down) throw new Error('TEST bus down');
    this.sent.push(o);
  }
}

describe('venue Profit lock (J-wallet-26)', () => {
  let now: Date;
  let fills: { realisedPnl: Amount | null; filledAt: Date }[];
  let free: Amount;
  let spot: Amount;
  let termsAsked: string[];
  let fee: MaybeKnown<Amount>;
  let down: boolean;
  let refuses: { fills?: VenueRefusalError; terms?: VenueRefusalError };
  let refused: boolean;
  let signed: Map<string, string>;
  let store: InMemoryProfitLockStore;
  let notices: Notices;
  let locks: VenueProfitLocks;

  beforeEach(() => {
    now = new Date('2026-11-25T12:00:00.000Z'); // a Wednesday
    fills = [];
    free = a('5000');
    spot = a('7');
    termsAsked = [];
    fee = { known: true, value: a('1') };
    down = false;
    refuses = {};
    refused = false;
    signed = new Map();
    store = new InMemoryProfitLockStore();
    notices = new Notices();
    const read = <T>(value: T) => {
      if (down) throw new Error('TEST venue down');
      if (refused)
        throw new VenueRefusalError({
          venueId: VENUE,
          code: 'venue_down',
          detail: "info userFillsByTime not sent: the venue's rate limit holds reads for 8 s more",
        });
      return { venueId: VENUE, value, asOf: now };
    };
    const venue = {
      venue: { id: VENUE, displayName: 'TEST venue', proofLevel: 'simulator' },
      fills: async (_acc: unknown, since: Date) => {
        if (refuses.fills) throw refuses.fills;
        return read(fills.filter((f) => f.filledAt.getTime() >= since.getTime()));
      },
      // Shaped like Hyperliquid: spot USDC is a balance of its own beside the perpetual account's USDC-PERP, the
      // asset its account summary names and the one its withdrawals draw on.
      balances: async () =>
        read([
          { asset: 'USDC', free: spot, locked: a('0'), total: spot },
          { asset: 'USDC-PERP', free, locked: a('0'), total: free },
        ]),
      accountSummary: async () => read({ asset: 'USDC-PERP', equity: free, free, usedMargin: a('0'), maintenanceMargin: a('0') }),
      withdrawalTerms: async (asset: string) => {
        if (refuses.terms) throw refuses.terms;
        termsAsked.push(asset);
        return read({ asset, fee, networkFee: { known: false }, arrivalSeconds: null });
      },
    };
    locks = new VenueProfitLocks({
      door: { venue: async () => venue as never, account: async (owner: string) => ({ venueId: VENUE, owner, subAccount: null }) } as never,
      store,
      actions: {
        find: async (_u: string, key: string) =>
          signed.has(key) ? ({ signature: { signature: '0x' }, prepared: { nonce: signed.get(key) } } as never) : null,
      },
      notices,
      ourAddresses: [OURS],
      now: () => now,
    });
  });

  const set = (coldWallet = COLD, target = '200', share = '50') => locks.set(person, { owner: OWNER, target, share, coldWallet });
  const close = (pnl: string, at = now) => fills.push({ realisedPnl: a(pnl), filledAt: at });

  const refusal = (code: VenueRefusalCode, detail: string) => new VenueRefusalError({ venueId: VENUE, code, detail });

  it('a venue that publishes no withdrawal terms still reads the week’s profit, and its offer’s fee is not known', async () => {
    refuses.terms = refusal('not_offered', 'TEST venue does not offer withdrawalTerms');
    await set();
    close('300');
    const view = await locks.get(person, OWNER);
    expect(view.week).toMatchObject({ readable: true, unread: null, profit: '300' });
    expect(view.withdrawal).toMatchObject({ amount: '150', fee: { known: false }, withdrawable: '5000' });
  });

  it('a week that can’t be read says why: the venue limits reads, refused this one, or did not answer', async () => {
    await set();
    const why = async () => (await locks.get(person, OWNER)).week.unread;
    refuses.fills = refusal('venue_down', "info userFillsByTime not sent: the venue's rate limit holds reads for 7 s more");
    expect(await why()).toBe('rate_limited');
    refuses.fills = refusal('venue_rejected', 'TEST refused');
    expect(await why()).toBe('refused');
    refuses.fills = refusal('venue_down', 'TEST no answer within the timeout');
    expect(await why()).toBe('no_answer');
  });

  it('#6b a read the venue budget refused is no reading: no offer, no message, no read time recorded (#13672)', async () => {
    const lock = await set();
    const before = await store.get({ userId: person.userId, venueId: VENUE, owner: OWNER });
    now = new Date(now.getTime() + 60_000);
    close('900');
    // The refusal `readOnce` (packages/venue-hyperliquid/src/core.ts) gives a read it held back without sending it.
    refused = true;
    expect(await locks.tick()).toEqual({ offered: 0, published: 0 });
    expect(await store.offer(lock.lockId!, startOfUtcWeek(now))).toBeNull();
    expect(notices.sent).toHaveLength(0);
    expect((await store.get({ userId: person.userId, venueId: VENUE, owner: OWNER }))?.lastReadAt).toEqual(before?.lastReadAt);

    // The next round reads again and makes the week's one offer.
    refused = false;
    expect(await locks.tick()).toEqual({ offered: 1, published: 1 });
    expect(notices.sent).toMatchObject([{ profit: a('900'), amount: a('450') }]);
  });
});
