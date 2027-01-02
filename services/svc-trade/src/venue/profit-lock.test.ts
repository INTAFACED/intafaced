import { bookedNet } from '@intafaced/venue-practice';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type MaybeKnown } from '@intafaced/venue-contracts';
import { InMemoryProfitLockStore, type ProfitLockOffer } from './profit-lock-store.js';
import { ProfitLockError, VenueProfitLocks, filledIn, profitLockOfferKey, startOfUtcWeek, type ProfitLockNotices } from './profit-lock.js';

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
  let fills: { realisedPnl: Amount | null; settlementAdjustment?: Amount; filledAt: Date }[];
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
      venue: { id: VENUE, displayName: 'TEST venue', proofLevel: 'simulator', withdrawalDecimals: 6 },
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

  it('counts the signed collateral settlement before offering a share of the week', async () => {
    await set();
    close('700');
    fills.push({ realisedPnl: a('-480'), settlementAdjustment: a('-25'), filledAt: now });
    expect(await locks.get(person, OWNER)).toMatchObject({ week: { profit: '195' }, offer: null });
    close('10');
    fills.push({ realisedPnl: a('-20'), settlementAdjustment: a('15'), filledAt: now });
    expect(await locks.get(person, OWNER)).toMatchObject({ week: { profit: '200' }, offer: { amount: '100' } });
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
    expect(o!.amount).toBe(a('115.061728'));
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
    expect(new Set(termsAsked)).toEqual(new Set(['USDC-PERP']));
    expect(filledIn(a('5'), a('0.5'), { known: true, value: a('1') })).toEqual({ amount: 0n, cut: true, withdrawable: 0n });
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

it('a practice profit lock waits for the same booked net wins as a Friday payday', async () => {
  const { PRACTICE_VENUE_ID: venueId } = await import('@intafaced/venue-contracts');
  const store = new InMemoryProfitLockStore();
  const at = new Date('2026-11-25T12:00:00Z');
  const weekFrom = startOfUtcWeek(at);
  const id = 'lock';
  await store.save({
    id,
    userId: person.userId,
    owner: OWNER,
    venueId,
    asset: 'USDC',
    coldWallet: COLD,
    target: a('200'),
    share: a('50'),
    weekFrom,
    at,
  });
  const fill = {
    fillId: 'one',
    symbol: 'BTC',
    feeAsset: 'USDC',
    filledAt: weekFrom,
    realisedPnl: a('210'),
    venueFee: a('6'),
    builderFee: a('1'),
  };
  const funding = {
    account: 'same',
    asOf: at,
    reportedAt: at,
    value: [{ paymentId: 'hour', asset: 'USDC', periodAt: weekFrom, amount: a('-4') }],
  };
  const venue = {
    venue: { id: venueId },
    markets: async () => ({ value: [{ symbol: 'BTC', quoteAsset: 'USDC' }] }),
    fills: async () => ({ account: 'same', asOf: at, value: [fill] }),
    fundingPayments: async () => funding,
    practiceEarnings: async () => ({
      ...funding,
      venueId,
      value: bookedNet([fill], funding.value, { asset: 'USDC', quoteOf: new Map([['BTC', 'USDC']]), from: weekFrom, until: at }),
    }),
  };
  const locks = new VenueProfitLocks({
    door: { venue: async () => venue } as never,
    store,
    actions: { find: async () => null },
    notices: { publish: async () => {} },
    ourAddresses: [],
    now: () => at,
  });
  await locks.tick();
  expect(await store.offer(id, weekFrom)).toBeNull();
  fill.realisedPnl = a('211');
  await locks.tick();
  expect(await store.offer(id, weekFrom)).toMatchObject({ profit: a('200'), amount: a('100') });
});
