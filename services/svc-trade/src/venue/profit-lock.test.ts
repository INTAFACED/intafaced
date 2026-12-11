import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type MaybeKnown, type VenueRefusalCode } from '@intafaced/venue-contracts';
import { InMemoryProfitLockStore, type ProfitLockOffer } from './profit-lock-store.js';
import {
  ProfitLockError,
  VenueProfitLocks,
  coldWalletOf,
  filledIn,
  profitLockOfferKey,
  shareOf,
  startOfUtcWeek,
  weekAt,
  type ProfitLockNotices,
} from './profit-lock.js';

// J-wallet-26 in svc-trade: the weekly Profit lock on the person's own venue account, on a TEST venue figure set held in
// memory. Nothing is sent to the venue from here and nothing is posted; every figure is TEST. One offer and one message
// per week; a share above what the venue lets the account withdraw is cut to it; a venue read that fails is named and
// makes no offer; a closed offer stays closed; a signed one is read from the door's own record by its key.

const a = parseAmount;
const OWNER = '0x1111111111111111111111111111111111111111';
const COLD = '0x52908400098527886e0f7030069857d2e4169ee7';
const COLD_CHECKSUM = '0x52908400098527886E0F7030069857D2E4169EE7';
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

  it('#1 saves the setting; an INTAFACED address, a mistyped one or the account’s own wallet is refused naming why', async () => {
    await expect(set(OURS)).rejects.toMatchObject({ code: 'trade.profit_lock_address_ours', field: 'Cold wallet' });
    const typo = `${COLD_CHECKSUM.slice(0, -1)}e`;
    await expect(set(typo)).rejects.toMatchObject({ code: 'trade.profit_lock_address_mistyped' });
    await expect(set(OWNER)).rejects.toMatchObject({ code: 'trade.profit_lock_field_invalid' });
    await expect(set('0x1234')).rejects.toBeInstanceOf(ProfitLockError);
    await expect(set(COLD, '0')).rejects.toMatchObject({ field: 'Weekly target' });
    await expect(set(COLD, '200', '101')).rejects.toMatchObject({ field: 'Share to lock' });
    const view = await set(COLD_CHECKSUM);
    expect(view.setting).toMatchObject({ target: '200', share: '50', coldWallet: COLD });
    expect(view.week).toMatchObject({ from: '2026-11-23T00:00:00.000Z', readable: true, profit: '0' });
    expect(view.offer).toBeNull();
  });

  it('#2 one offer and one message per week, under its business key, even when the bus was down once', async () => {
    await set();
    close('150');
    expect((await locks.tick()).offered).toBe(0);
    close('80.123456789');
    notices.down = true;
    expect((await locks.tick()).offered).toBe(1);
    expect(notices.sent).toHaveLength(0);
    notices.down = false;
    await locks.tick();
    close('500');
    await locks.tick();
    expect(notices.sent).toHaveLength(1);
    const [o] = notices.sent;
    expect(o!.offerKey).toBe(
      profitLockOfferKey({ userId: person.userId, venueId: VENUE, owner: OWNER }, new Date('2026-11-23T00:00:00.000Z')),
    );
    expect(o!.profit).toBe(a('230.123456789'));
    expect(o!.amount).toBe(a('115.061728')); // 50%, rounded down to USDC's smallest unit
  });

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
    // The cap and the fee are the perpetual account's (USDC-PERP), never spot USDC's 7, which the venue won't withdraw.
    expect(new Set(termsAsked)).toEqual(new Set(['USDC-PERP']));
    expect(filledIn(a('5'), a('0.5'), { known: true, value: a('1') })).toEqual({ amount: 0n, cut: true, withdrawable: 0n });
  });

  it('#4 a signed withdrawal is read from the door’s record by the offer’s key: the offer is signed and offers nothing more', async () => {
    await set();
    close('300');
    const { offer } = await locks.get(person, OWNER);
    signed.set(offer!.withdrawalKey, '42');
    const view = await locks.get(person, OWNER);
    expect(view.offer).toMatchObject({ state: 'signed', nonce: '42' });
    expect(view.withdrawal).toBeNull();
    await expect(locks.decline(person, OWNER, offer!.offerKey)).rejects.toMatchObject({ code: 'trade.profit_lock_no_offer' });
  });

  it('#5 a week later (TEST clock) the target passes again, the offer is closed, and nothing comes back that week', async () => {
    const lock = await set();
    close('300', new Date(now.getTime() - 1000));
    await locks.tick();
    store.age(lock.lockId!, 7 * 24 * 60 * 60 * 1000, now);
    now = new Date(now.getTime() + 60_000);
    let view = await locks.get(person, OWNER);
    expect(view.week.from).toBe(new Date(now.getTime() - 60_000).toISOString());
    expect(view.week.profit).toBe('0');
    expect(view.offer).toBeNull();
    close('250');
    view = await locks.get(person, OWNER);
    expect(view.offer).toMatchObject({ state: 'ready', profit: '250', amount: '125' });
    view = await locks.decline(person, OWNER, view.offer!.offerKey);
    expect(view.offer?.state).toBe('declined');
    expect(view.withdrawal).toBeNull();
    close('1000');
    await locks.tick();
    expect((await locks.get(person, OWNER)).offer?.state).toBe('declined');
    await locks.publishPending();
    expect(notices.sent).toHaveLength(2);
  });

  it('#5 the TEST clock moved a day a call, with the engine passing between calls, never counts the ended week’s fills', async () => {
    const lock = await set();
    close('300', new Date(now.getTime() - 1000));
    await locks.tick();
    expect(notices.sent).toHaveLength(1);
    // The journey moves the week back seven times, a day a call, while the engine keeps passing: once a move rolls the week
    // to the moment of aging, the next move puts its start back before that moment, where the ended week's fills are.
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
    // Reading the venue's fills from view.week.from agrees with the offer (never pulls in the ended week's two closes).
    const venueProfit = fills
      .filter((f) => f.realisedPnl !== null && f.filledAt.getTime() >= Date.parse(view.week.from))
      .reduce((sum, f) => sum + f.realisedPnl!, 0n);
    expect(venueProfit).toBe(a('298'));
    expect(shareOf(venueProfit, a('50'))).toBe(a('149'));
    down = true;
    const unread = await locks.get(person, OWNER);
    expect(unread.week).toMatchObject({ readable: false, from: agedAt.toISOString() });
  });

  it('#6 a venue that can’t be read is named with the last time it was read, never counted as no profit; no offer is made', async () => {
    await set();
    const readAt = now;
    now = new Date(now.getTime() + 60_000);
    down = true;
    close('900');
    const view = await locks.get(person, OWNER);
    expect(view.week).toMatchObject({ readable: false, profit: null, lastReadAt: readAt.toISOString() });
    expect(view.offer).toBeNull();
    await locks.tick();
    expect(notices.sent).toHaveLength(0);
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

  it('weeks: Monday 00:00 UTC; a lock rolls once its seven days are up', () => {
    expect(startOfUtcWeek(new Date('2026-11-29T23:59:59Z')).toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(startOfUtcWeek(new Date('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    const lock = { weekFrom: new Date('2026-11-23T00:00:00Z'), testAgedAt: null };
    expect(weekAt(lock, new Date('2026-12-02T10:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(shareOf(a('0.000001'), a('50'))).toBe(0n);
    expect(coldWalletOf(COLD_CHECKSUM, OWNER, [])).toBe(COLD);
  });
});
