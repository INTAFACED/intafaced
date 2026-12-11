import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type MaybeKnown, type VenueRefusalCode } from '@intafaced/venue-contracts';
import { InMemoryProfitLockStore, type ProfitLockOffer } from './profit-lock-store.js';
import { VenueProfitLocks, filledIn, shareOf, startOfUtcWeek, type ProfitLockNotices } from './profit-lock.js';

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
    now = new Date('2026-11-25T12:00:00.000Z');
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



  it('#3 the withdrawal is filled in with the share, and cut to what the venue lets the account withdraw, saying so', async () => {
    await set();
    close('300');
    let view = await locks.get(person, OWNER);
    expect(view.offer).toMatchObject({ state: 'ready', amount: '150', coldWallet: COLD });
    expect(view.withdrawal).toMatchObject({
      amount: '150',
      cut: false,
      free: '5000',
      withdrawable: '4999',
      fee: { known: true, value: '1' },
    });
    free = a('101');
    view = await locks.get(person, OWNER);
    expect(view.withdrawal).toMatchObject({ amount: '100', cut: true, withdrawable: '100' });
    expect(new Set(termsAsked)).toEqual(new Set(['USDC-PERP']));
    expect(filledIn(a('5'), a('0.5'), { known: true, value: a('1') })).toEqual({ amount: 0n, cut: true, withdrawable: 0n });
  });



  it('#5 the TEST clock moved a day a call, with the engine passing between calls, never counts the ended week’s fills', async () => {
    const lock = await set();
    close('300', new Date(now.getTime() - 1000));
    await locks.tick();
    expect(notices.sent).toHaveLength(1);
    for (let i = 0; i < 7; i += 1) {
      now = new Date(now.getTime() + 100);
      store.age(lock.lockId!, 24 * 60 * 60 * 1000, now);
      await locks.tick();
    }
    now = new Date(now.getTime() + 60_000);
    let view = await locks.get(person, OWNER);
    expect(view.week.profit).toBe('0');
    expect(view.offer).toBeNull();
    expect(notices.sent).toHaveLength(1);
    close('250');
    view = await locks.get(person, OWNER);
    expect(view.offer).toMatchObject({ state: 'ready', profit: '250', amount: '125' });
    await locks.tick();
    expect(notices.sent.map((o) => o.profit)).toEqual([a('300'), a('250')]);
  });

  it('#5 view.week.from names the moment fills actually count from after mid-loop ticks (run 46896870960)', async () => {
    const lock = await set();
    close('298', new Date(now.getTime() - 2000));
    await locks.tick();
    close('298', new Date(now.getTime() - 1000));
    await locks.tick();
    let agedAt = now;
    for (let i = 0; i < 7; i += 1) {
      now = new Date(now.getTime() + 100);
      agedAt = now;
      store.age(lock.lockId!, 24 * 60 * 60 * 1000, now);
      await locks.tick();
    }
    now = new Date(now.getTime() + 60_000);
    close('298');
    const view = await locks.get(person, OWNER);
    expect(view.week.from).toBe(agedAt.toISOString());
    expect(view.week.profit).toBe('298');
    expect(view.offer).toMatchObject({ state: 'ready', profit: '298', amount: '149' });
    const venueProfit = fills
      .filter((f) => f.realisedPnl !== null && f.filledAt.getTime() >= Date.parse(view.week.from))
      .reduce((sum, f) => sum + f.realisedPnl!, 0n);
    expect(venueProfit).toBe(a('298'));
    expect(shareOf(venueProfit, a('50'))).toBe(a('149'));
    down = true;
    const unread = await locks.get(person, OWNER);
    expect(unread.week).toMatchObject({ readable: false, from: agedAt.toISOString() });
  });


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
    refused = true;
    expect(await locks.tick()).toEqual({ offered: 0, published: 0 });
    expect(await store.offer(lock.lockId!, startOfUtcWeek(now))).toBeNull();
    expect(notices.sent).toHaveLength(0);
    expect((await store.get({ userId: person.userId, venueId: VENUE, owner: OWNER }))?.lastReadAt).toEqual(before?.lastReadAt);

    refused = false;
    expect(await locks.tick()).toEqual({ offered: 1, published: 1 });
    expect(notices.sent).toMatchObject([{ profit: a('900'), amount: a('450') }]);
  });

});
