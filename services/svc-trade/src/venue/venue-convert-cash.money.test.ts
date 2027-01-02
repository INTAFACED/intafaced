import type http from 'node:http';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { partial } from '@intafaced/service-kit/testing';
import type { BankCashLeg } from '@intafaced/contracts/bank-cash-leg-procedures';
import { formatAmount, mul, parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import type { CashLegPort } from '../convert/cash-leg-client.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import type { CoolDownGuard } from './cool-down.js';
import type { VenueWalletConnectionGate } from './wallet-connection.js';
import { MemoryConvertQuoteStore, VenueConverts, cashLegKey } from './venue-convert.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-cex-spot-11 #11')));
const owner = key.address.toLowerCase();
const FWD = { 'x-intafaced-principal': 'p', 'x-intafaced-signature': 's' };

let server: http.Server;
let sim: TestVenueSimulator;
let url: string;
let account: UserVenueAccount;

beforeAll(async () => {
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  const { seedTestVenue } = await import('@intafaced/venue-sim');
  await seedTestVenue(sim);
  account = { venueId: sim.venue.id, owner, subAccount: null };
});
afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

function partner(opts: { offered?: boolean; loseNext?: number; dropNext?: number; unreadable?: boolean } = {}) {
  const legs = new Map<string, BankCashLeg>();
  const asked: string[] = [];
  let held = a('100');
  let lose = opts.loseNext ?? 0;
  let drop = opts.dropNext ?? 0;
  const port: CashLegPort = {
    async offers(forwarded) {
      expect(forwarded).toEqual(FWD);
      return opts.offered === false
        ? { offers: [], reason: 'the partner has switched cash through a coin off for this person' }
        : { offers: [{ cash: 'EUR', coin: 'USDC', rate: a('1.08'), available: held, label: 'TEST partner bank', test: true }], reason: '' };
    },
    async carry(forwarded, ask) {
      expect(forwarded).toEqual(FWD);
      asked.push(ask.legKey);
      if (drop > 0) {
        drop -= 1;
        return { state: 'unknown' };
      }
      let leg = legs.get(ask.legKey);
      if (!leg) {
        const spend = a(ask.spend);
        if (spend > held) return { state: 'refused', code: 'bank.partner_insufficient_funds', message: 'not enough' };
        held -= spend;
        const delivered = (mul(spend, a('1.08'), 'floor') / 10n ** 12n) * 10n ** 12n;
        sim.deposit({ venueId: ask.venue.venueId, owner: ask.venue.owner, subAccount: null }, ask.coin, delivered, `84532:${ask.legKey}:0`);
        leg = {
          legKey: ask.legKey,
          cash: ask.cash,
          coin: ask.coin,
          paid: ask.spend,
          delivered: formatAmount(delivered),
          rate: '1.08',
          venue: ask.venue,
          state: 'delivered',
          moveId: `move-${legs.size + 1}`,
          movedAt: new Date(TEST_NOW_MS).toISOString(),
          deliveredAt: new Date(TEST_NOW_MS).toISOString(),
          label: 'TEST partner bank',
          test: true,
        };
        legs.set(ask.legKey, leg);
      }
      if (lose > 0) {
        lose -= 1;
        return { state: 'unknown' };
      }
      return { state: 'carried', leg };
    },
    async leg(_forwarded, k) {
      if (opts.unreadable) return 'unread';
      return legs.get(k) ?? null;
    },
  };
  return { port, legs, asked, held: () => held };
}

function desk(cashLeg: CashLegPort, opts: { now?: () => Date; coolDown?: CoolDownGuard; connected?: () => Promise<void> } = {}) {
  const now = opts.now ?? (() => new Date(TEST_NOW_MS));
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: { address: '0x00000000000000000000000000000000000000c1', feeBps: a('1') },
    slippageCapBps: 50,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now,
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
    ...(opts.coolDown ? { coolDown: opts.coolDown } : {}),
    ...(opts.connected ? { walletConnection: partial<VenueWalletConnectionGate>({ assertLive: opts.connected }) } : {}),
  });
  const converts = new VenueConverts({
    store: new MemoryConvertQuoteStore(),
    now,
    enabled: true,
    windowMs: 15_000,
    slippageCapBps: 50,
    cashLeg,
  }).forPerson(FWD);
  return { door, converts };
}

let n = 0;
const nextKey = () => `cash-key-${String(++n).padStart(4, '0')}`;
const usdc = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.total ?? 0n;

describe('venue Convert: cash through a coin (#11)', () => {
  // Catches: cash turned into the coin in between while a pause then refuses the coin they wanted, or a carried leg that a later pause hides.
  it('asks the pause before the cash moves, and only then', async () => {
    let paused = true;
    const pause = new UserVenueDoorError('TEST: a pause after a loss', 'trade.cool_down_active', 422);
    const coolDown = partial<CoolDownGuard>({
      admit: async () => {
        if (paused) throw pause;
        return [];
      },
    });
    const p = partner({ loseNext: 1 });
    const { door, converts } = desk(p.port, { coolDown });
    const q = await converts.quote(door, principal, { owner, from: 'EUR', to: 'BTC', amount: a('10'), quoteKey: nextKey() });
    const input = { owner, quoteId: q.quoteId };
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.cool_down_active' });
    expect([p.asked, p.legs.size, p.held()]).toEqual([[], 0, a('100')]);
    paused = false;
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.convert_cash_leg_unknown' });
    expect(p.held()).toBe(a('90'));
    expect((await converts.accept(door, principal, input)).cashLeg).toMatchObject({ paid: '10' });
    expect([p.legs.size, p.held()]).toEqual([1, a('90')]);
  });

  // Catches: cash carried to the trading account of a wallet that isn't theirs, because its connection was asked about only for the order after it.
  it('asks whether the wallet is theirs before the cash moves', async () => {
    let theirs = false;
    const p = partner();
    const connected = async () => {
      if (!theirs) throw new UserVenueDoorError('TEST: not connected', 'trade.wallet_connection_none', 403);
    };
    const { door, converts } = desk(p.port, { connected });
    const q = await converts.quote(door, principal, { owner, from: 'EUR', to: 'BTC', amount: a('10'), quoteKey: nextKey() });
    const input = { owner, quoteId: q.quoteId };
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.wallet_connection_none' });
    expect([p.asked, p.held()]).toEqual([[], a('100')]);
    theirs = true;
    expect((await converts.accept(door, principal, input)).cashLeg).toMatchObject({ paid: '10' });
  });

  it('past the window, a carried cash leg is read back, never carried again, and named in the refusal', async () => {
    const p = partner({ loseNext: 1 });
    let t = TEST_NOW_MS;
    const { door, converts } = desk(p.port, { now: () => new Date(t) });
    const q = await converts.quote(door, principal, { owner, from: 'EUR', to: 'BTC', amount: a('10'), quoteKey: nextKey() });
    const input = { owner, quoteId: q.quoteId };
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.convert_cash_leg_unknown' });
    expect(p.held()).toBe(a('90'));
    const coin = await usdc();
    t = q.freshUntil.getTime() + 1;
    const late = converts.accept(door, principal, input);
    await expect(late).rejects.toMatchObject({ code: 'trade.convert_quote_expired' });
    await expect(late).rejects.toThrow(/cash leg was carried: 10 EUR became 10\.8 USDC/);
    expect(p.asked).toEqual([cashLegKey(owner, q.quoteId)]);
    expect(p.legs.size).toBe(1);
    expect(p.held()).toBe(a('90'));
    expect(await usdc()).toBe(coin);
  });

  it('past the window, a cash leg the partner never recorded asks the partner for nothing', async () => {
    const p = partner({ dropNext: 1 });
    let t = TEST_NOW_MS;
    const { door, converts } = desk(p.port, { now: () => new Date(t) });
    const q = await converts.quote(door, principal, { owner, from: 'EUR', to: 'BTC', amount: a('10'), quoteKey: nextKey() });
    const input = { owner, quoteId: q.quoteId };
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.convert_cash_leg_unknown' });
    expect(p.legs.size).toBe(0);
    const coin = await usdc();
    t = q.freshUntil.getTime() + 1;
    const late = converts.accept(door, principal, input);
    await expect(late).rejects.toMatchObject({ code: 'trade.convert_quote_expired' });
    await expect(late).rejects.toThrow(/Nothing was signed or sent/);
    expect(p.asked).toEqual([cashLegKey(owner, q.quoteId)]);
    expect(p.legs.size).toBe(0);
    expect(p.held()).toBe(a('100'));
    expect(await usdc()).toBe(coin);
  });

  it('past the window, a cash leg the partner cannot read is unknown, and nothing is carried', async () => {
    const p = partner({ loseNext: 1, unreadable: true });
    let t = TEST_NOW_MS;
    const { door, converts } = desk(p.port, { now: () => new Date(t) });
    const q = await converts.quote(door, principal, { owner, from: 'EUR', to: 'BTC', amount: a('10'), quoteKey: nextKey() });
    const input = { owner, quoteId: q.quoteId };
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.convert_cash_leg_unknown' });
    t = q.freshUntil.getTime() + 1;
    await expect(converts.accept(door, principal, input)).rejects.toMatchObject({ code: 'trade.convert_cash_leg_unknown' });
    expect(p.asked).toEqual([cashLegKey(owner, q.quoteId)]);
    expect(p.legs.size).toBe(1);
    expect(p.held()).toBe(a('90'));
  });
});
