import { describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  encodeVenueWire,
  venueClientOrderId,
  type UserVenueAccount,
  type UserVenueNotOffered,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import {
  TEST_VENUE_FEE_TIERS,
  TEST_VENUE_MARKETS,
  TestVenueSimulator,
  WEIGHT_CALLER_HEADER,
  answerTestVenue,
  startTestVenueServer,
  type SimOptions,
  type TestVenueTypedData,
} from './index.js';

/**
 * Strict real-venue mode: venue-sim matches the real venue's refusals and omissions so venue bugs break CI
 * before the hosted beta:
 *   1. prices at 5 significant figures or fewer (whole numbers always allowed), a longer one refused as Hyperliquid refuses it;
 *   2. `null` price bands and unpublished per-market fees (`ratesByTier: true`) where the venue publishes none;
 *   3. what the real venue's adapter refuses `not_offered` (its action kinds and the reads it lacks), with its answer;
 *   4. a cancel visible only one poll later on `openOrders` and `orderByClientId`;
 *   5. a per-minute request-weight cap that answers HTTP 429.
 */

const a = (s: string): Amount => parseAmount(s);
const TRADER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const;
const TRADER = privateKeyToAccount(TRADER_KEY);
const OWNER = TRADER.address.toLowerCase();
/** TEST: a real venue's adapter that refuses one action kind and lacks one read (the Hyperliquid one is checked in packages/venue-hyperliquid sim-parity.test.ts). */
const REAL_VENUE: UserVenueNotOffered = {
  intents: { create_sub_account: 'sub-accounts are not offered (TEST)' },
  reads: ['subAccounts'],
};

function makeStrictSim(nowMs = Date.UTC(2026, 11, 2, 12, 0, 0), extra: Record<string, unknown> = {}) {
  let now = nowMs;
  const markets = TEST_VENUE_MARKETS.map((m) =>
    m.symbol === 'BTC-PERP' ? { ...m, tickSize: a('0.1'), triggerSources: ['mark'] as const } : m,
  );
  const opts = {
    clock: () => new Date(now),
    markets,
    feeSchedule: TEST_VENUE_FEE_TIERS,
    cancelsPerAction: 10,
    realVenue: REAL_VENUE,
    ...extra,
  } as SimOptions;
  const sim = new TestVenueSimulator(opts);
  const account: UserVenueAccount = { venueId: sim.venue.id, owner: OWNER, subAccount: null };
  return {
    sim,
    account,
    advanceMs: (ms: number) => {
      now += ms;
    },
  };
}

async function signAndSubmit(sim: TestVenueSimulator, account: UserVenueAccount, intent: VenueIntent) {
  const prepared = await sim.prepare(account, { role: 'owner', address: OWNER }, intent);
  const typed = prepared.typedData as TestVenueTypedData;
  const signature = await TRADER.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: OWNER });
}

async function refuseOf(fn: () => Promise<unknown>): Promise<VenueRefusalError['refusal']> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof VenueRefusalError) return err.refusal;
    throw err;
  }
  throw new Error('expected VenueRefusalError, but call succeeded');
}

describe('strict real-venue mode', () => {
  it('1. caps fractional prices at 5 significant figures (whole numbers allowed) and refuses longer ones as Hyperliquid does', async () => {
    const { sim, account } = makeStrictSim();
    sim.deposit(account, 'USDC', a('100000'), 'dep:sigfig:1');
    await signAndSubmit(sim, account, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });

    const orderAt = (price: string, key: string): VenueIntent => ({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      amount: a('0.001'),
      price: a(price),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    });

    // 6 significant figures (e.g. 62744.2): refused with the venue's words.
    const sixSig = await refuseOf(() => sim.preview(account, orderAt('62744.2', 'order:strict:6sig') as never));
    expect(sixSig.code).toBe('venue_rejected');
    expect(sixSig.detail).toContain('BTC-PERP: price 62744.2 has 6 significant figures; the venue takes at most 5 (or a whole number)');

    // Also refused at prepare.
    const prepSix = await refuseOf(() => sim.prepare(account, { role: 'owner', address: OWNER }, orderAt('59302.8', 'order:strict:6sig2')));
    expect(prepSix.code).toBe('venue_rejected');
    expect(prepSix.detail).toContain('has 6 significant figures; the venue takes at most 5');

    // Trigger price with 6 significant figures is refused too.
    const trigSix = await refuseOf(() =>
      sim.prepare(
        account,
        { role: 'owner', address: OWNER },
        {
          ...(orderAt('62744', 'order:strict:trig6') as Extract<VenueIntent, { kind: 'place_order' }>),
          reduceOnly: true,
          trigger: { price: a('62744.2'), source: 'mark', role: 'stop_loss' },
        },
      ),
    );
    expect(trigSix.code).toBe('venue_rejected');
    expect(trigSix.detail).toContain('BTC-PERP trigger: price 62744.2 has 6 significant figures');

    // Whole numbers (5 or 6 digits) and <= 5 significant-figure decimals are accepted.
    const whole = await signAndSubmit(sim, account, orderAt('62744', 'order:strict:whole'));
    expect(whole).toMatchObject({ definite: true, accepted: true });
    const sixDigitWhole = await signAndSubmit(sim, account, orderAt('100000', 'order:strict:whole6'));
    expect(sixDigitWhole).toMatchObject({ definite: true, accepted: true });
    const fiveSig = await signAndSubmit(sim, account, orderAt('6274.2', 'order:strict:5sig'));
    expect(fiveSig).toMatchObject({ definite: true, accepted: true });

    // Default (non-strict) mode keeps accepting 6 sig figs on a 0.1 tick for backwards compatibility.
    const loose = new TestVenueSimulator({
      clock: () => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)),
      markets: TEST_VENUE_MARKETS.map((m) => (m.symbol === 'BTC-PERP' ? { ...m, tickSize: a('0.1') } : m)),
      feeSchedule: TEST_VENUE_FEE_TIERS,
    });
    const looseAcc: UserVenueAccount = { venueId: loose.venue.id, owner: OWNER, subAccount: null };
    loose.deposit(looseAcc, 'USDC', a('100000'), 'dep:loose:1');
    await signAndSubmit(loose, looseAcc, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    const looseOk = await signAndSubmit(loose, looseAcc, orderAt('62744.2', 'order:loose:6sig'));
    expect(looseOk).toMatchObject({ definite: true, accepted: true });
  });

  it('2. publishes null price bands and unpublished per-market fees (ratesByTier: true) where the venue publishes none', async () => {
    const { sim, account } = makeStrictSim();
    const publicMarkets = (await sim.markets(null)).value;
    const btcSpot = publicMarkets.find((m) => m.symbol === 'BTC-USDC')!;
    const btcPerp = publicMarkets.find((m) => m.symbol === 'BTC-PERP')!;
    const xrsk = publicMarkets.find((m) => m.symbol === 'XRSK-PERP')!;

    // Price bands: null and { known: false } across markets where the real venue publishes none.
    expect(btcSpot.priceBandBps).toBeNull();
    expect(btcSpot.priceBand).toEqual({ known: false });
    expect(btcPerp.priceBandBps).toBeNull();
    expect(xrsk.priceBandBps).toBeNull();

    // Per-market fees on public markets(null): unpublished ({ known: false }), matching Hyperliquid.
    expect(btcSpot.makerFeeBps).toEqual({ known: false });
    expect(btcSpot.takerFeeBps).toEqual({ known: false });
    expect(btcPerp.makerFeeBps).toEqual({ known: false });
    expect(btcPerp.takerFeeBps).toEqual({ known: false });

    // feeStatus declares ratesByTier: true, and reports Tier 0 rates for an account.
    const statusNull = (await sim.feeStatus(null)).value;
    expect(statusNull.ratesByTier).toBe(true);
    const statusAcc = (await sim.feeStatus(account)).value;
    expect(statusAcc.ratesByTier).toBe(true);
    expect(statusAcc.account?.spot.makerFeeBps).toEqual({ known: true, value: a('1') });
    expect(statusAcc.account?.spot.takerFeeBps).toEqual({ known: true, value: a('3.5') });
    expect(statusAcc.account?.perpetual.makerFeeBps).toEqual({ known: true, value: a('1.5') });
    expect(statusAcc.account?.perpetual.takerFeeBps).toEqual({ known: true, value: a('4.5') });

    // Account-scoped markets(account) answers the account's tier rates (matching Hyperliquid userFees).
    const accMarkets = (await sim.markets(account)).value;
    expect(accMarkets.find((m) => m.symbol === 'BTC-USDC')!.takerFeeBps).toEqual({ known: true, value: a('3.5') });
    expect(accMarkets.find((m) => m.symbol === 'BTC-PERP')!.takerFeeBps).toEqual({ known: true, value: a('4.5') });

    // /test/market-add leaves priceBandBps null by default in strict mode.
    const [addStatus] = await answerTestVenue(
      sim,
      'POST',
      '/test/market-add',
      JSON.stringify({ symbol: 'NEW-USDC', baseAsset: 'NEW', quoteAsset: 'USDC', maxOrderQty: '100', maxOrderNotional: '10000' }),
    );
    expect(addStatus).toBe(200);
    expect((await sim.markets(null)).value.find((m) => m.symbol === 'NEW-USDC')!.priceBandBps).toBeNull();
  });

  it("3. refuses what the real venue's adapter refuses, with its answer, over HTTP 422: an action kind at /prepare, a read", async () => {
    const { sim, account } = makeStrictSim();
    sim.deposit(account, 'USDC', a('100'), 'dep:arr:1');

    const intent: VenueIntent = { kind: 'create_sub_account', name: 'TEST sub', subAccountKey: 'sub:strict:1' };
    const prepare = JSON.stringify(encodeVenueWire({ account, signer: { role: 'owner', address: OWNER }, intent }));
    expect(await answerTestVenue(sim, 'POST', '/prepare', prepare)).toEqual([
      422,
      { refusal: { venueId: sim.venue.id, code: 'not_offered', detail: 'sub-accounts are not offered (TEST)' } },
    ]);
    // The venue's own TEST setup runs in-process and is not refused.
    await expect(sim.prepare(account, { role: 'owner', address: OWNER }, intent)).resolves.toMatchObject({ venueId: sim.venue.id });

    const subAccounts = JSON.stringify(encodeVenueWire({ account }));
    const [status, body] = await answerTestVenue(sim, 'POST', '/sub-accounts', subAccounts);
    expect([status, body]).toEqual([
      422,
      { refusal: { venueId: sim.venue.id, code: 'not_offered', detail: `${sim.venue.displayName} does not offer subAccounts` } },
    ]);
    // The journey's own record read is the test runner's, not the app's: still answered.
    expect((await answerTestVenue(sim, 'POST', '/sub-accounts', subAccounts, null, 'journey'))[0]).toBe(200);
    // A read the adapter has is answered: arrivals, which the Hyperliquid adapter reads.
    expect((await answerTestVenue(sim, 'POST', '/arrivals', subAccounts))[0]).toBe(200);
  });

  it('3. answers a refused read again only while a TEST switch names it as a stand-in, and refuses it once cleared', async () => {
    const { sim, account } = makeStrictSim();
    const subAccounts = JSON.stringify(encodeVenueWire({ account }));
    const switches = (body: unknown) => answerTestVenue(sim, 'POST', '/test/switches', JSON.stringify(body));
    expect((await answerTestVenue(sim, 'POST', '/sub-accounts', subAccounts))[0]).toBe(422);

    const [setStatus, set] = await switches({ standInReads: ['subAccounts'] });
    expect(setStatus).toBe(200);
    expect(set).toMatchObject({ standInReads: ['subAccounts'], label: 'TEST' });
    expect((await answerTestVenue(sim, 'POST', '/sub-accounts', subAccounts))[0]).toBe(200);

    // A name that is no venue read is refused, and the list stands as it was.
    expect((await switches({ standInReads: ['noSuchRead'] }))[0]).toBe(400);
    expect((await switches({ standInReads: 'subAccounts' }))[0]).toBe(400);
    expect((await switches({}))[1]).toMatchObject({ standInReads: ['subAccounts'] });

    expect((await switches({ standInReads: [] }))[0]).toBe(200);
    expect(await answerTestVenue(sim, 'POST', '/sub-accounts', subAccounts)).toEqual([
      422,
      { refusal: { venueId: sim.venue.id, code: 'not_offered', detail: `${sim.venue.displayName} does not offer subAccounts` } },
    ]);
  });

  it('4. makes a signed cancel visible on openOrders and orderByClientId only one poll later (while releasing the lock at once)', async () => {
    const { sim, account } = makeStrictSim();
    sim.deposit(account, 'USDC', a('10000'), 'dep:cancel:1');
    const key = 'order:strict:cancel-lag-1';
    const placed = await signAndSubmit(sim, account, {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: a('0.01'),
      price: a('50000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    });
    expect(placed).toMatchObject({ definite: true, accepted: true });
    const cloid = venueClientOrderId(sim.venue.id, key);

    // Cancel the order: write side accepts at once and frees the USDC lock.
    const cancelled = await signAndSubmit(sim, account, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: key });
    expect(cancelled).toMatchObject({ definite: true, accepted: true, order: { status: 'canceled' } });
    const usdc = (await sim.balances(account)).value.find((b) => b.asset === 'USDC')!;
    expect(usdc.locked).toBe(ZERO);

    // First poll on orderByClientId still reads open; second poll reads canceled.
    expect((await sim.orderByClientId(account, cloid)).value?.status).toBe('open');
    expect((await sim.orderByClientId(account, cloid)).value?.status).toBe('canceled');

    // First poll on openOrders still lists the order; second poll drops it.
    expect((await sim.openOrders(account)).value.map((o) => o.venueClientOrderId)).toContain(cloid);
    expect((await sim.openOrders(account)).value).toEqual([]);

    // Same for batch cancel_orders.
    const key2 = 'order:strict:cancel-lag-2';
    await signAndSubmit(sim, account, {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: a('0.01'),
      price: a('50000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: key2,
      builderFee: null,
    });
    const cloid2 = venueClientOrderId(sim.venue.id, key2);
    const batch = await signAndSubmit(sim, account, {
      kind: 'cancel_orders',
      orders: [{ symbol: 'BTC-USDC', venueClientOrderId: cloid2 }],
    });
    expect(batch).toMatchObject({ definite: true, accepted: true });
    expect((await sim.orderByClientId(account, cloid2)).value?.status).toBe('open');
    expect((await sim.orderByClientId(account, cloid2)).value?.status).toBe('canceled');
  });

  it('5. enforces a per-minute request-weight cap answering HTTP 429 with Retry-After, resetting next minute, with /health and /test/* exempt', async () => {
    const { sim, advanceMs } = makeStrictSim(Date.UTC(2026, 11, 2, 12, 0, 15), { weightBudgetPerMinute: 40 });

    // Two heavy /markets reads (20 weight each = 40) succeed; the third exceeds 40 and answers 429.
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}'))[0]).toBe(200);
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}'))[0]).toBe(200);
    const [status429, body429] = await answerTestVenue(sim, 'POST', '/markets', '{}');
    expect(status429).toBe(429);
    expect(body429).toMatchObject({ retryAfterSec: 45, weight: 40, limit: 40 });

    // /health, /venue, and /test/* remain exempt from the weight cap.
    const [healthStatus, healthBody] = await answerTestVenue(sim, 'GET', '/health', '');
    expect(healthStatus).toBe(200);
    expect(healthBody).toMatchObject({ ok: true, strict: true });
    expect((await answerTestVenue(sim, 'GET', '/venue', ''))[0]).toBe(200);
    expect((await answerTestVenue(sim, 'POST', '/test/switches', '{}'))[0]).toBe(200);

    // Advancing to the next minute resets the weight budget.
    advanceMs(45_000);
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}'))[0]).toBe(200);
  });

  it("5. a journey's own reads spend the test runner's budget, so the app's spent minute never refuses them (#13920)", async () => {
    const { sim } = makeStrictSim(Date.UTC(2026, 11, 5, 20, 42, 4), { weightBudgetPerMinute: 40 });

    // The app's services spend the whole minute (J-cex-spot-14 #11's run: 20000/20000 before the step's balance read).
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}'))[0]).toBe(200);
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}'))[0]).toBe(200);
    expect((await answerTestVenue(sim, 'POST', '/balances', '{}'))[0]).toBe(429);

    // The journey's record read is another caller with its own budget of the same size: answered.
    const [status, body] = await answerTestVenue(sim, 'POST', '/markets', '{}', null, 'journey');
    expect(status, JSON.stringify(body)).toBe(200);
    expect((await answerTestVenue(sim, 'POST', '/markets', '{}', null, 'journey'))[0]).toBe(200);
    // That budget is capped too, and spending it gave the app nothing back.
    expect((await answerTestVenue(sim, 'POST', '/balances', '{}', null, 'journey'))[0]).toBe(429);
    expect((await answerTestVenue(sim, 'POST', '/balances', '{}'))[0]).toBe(429);
  });

  it('charges a request carrying the journey caller header to the journey budget over HTTP, and any other to the app', async () => {
    const started = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      realVenue: REAL_VENUE,
      weightBudgetPerMinute: 20,
    } as Parameters<typeof startTestVenueServer>[0]);
    const markets = (headers: Record<string, string> = {}) =>
      fetch(`${started.url}/markets`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
    try {
      expect((await markets()).status).toBe(200);
      expect((await markets()).status).toBe(429);
      expect((await markets({ [WEIGHT_CALLER_HEADER]: 'someone-else' })).status).toBe(429);
      expect((await markets({ [WEIGHT_CALLER_HEADER]: 'journey' })).status).toBe(200);
      expect((await markets({ [WEIGHT_CALLER_HEADER]: 'journey' })).status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
    }
  });

  it('starts an HTTP server in strict real-venue mode with Retry-After on HTTP 429', async () => {
    const started = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      realVenue: REAL_VENUE,
      weightBudgetPerMinute: 20,
    } as Parameters<typeof startTestVenueServer>[0]);
    try {
      const health = await (await fetch(`${started.url}/health`)).json();
      expect(health).toMatchObject({ ok: true, strict: true });

      const first = await fetch(`${started.url}/markets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(first.status).toBe(200);

      const second = await fetch(`${started.url}/markets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(second.status).toBe(429);
      expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
    }
  });
});
