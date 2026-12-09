import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import {
  MemoryLedger,
  conversionInventory,
  houseFees,
  merchantClearing,
  merchantClearingHold,
  parseAmount,
  recipes,
  userAvailable,
  venueBoundary,
  type Amount,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';

import { type PlaceOrderRequest, type VenueOrder } from '@intafaced/venue-contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { composeGuards } from '../seams/guards.js';
import { createW5HaltsGuards } from '../seams/slots/w5-halts.js';
import { createRegistryReader } from '../registries/read-api.js';
import { createConversionInventory } from './inventory.js';
import { ConversionService, type ConversionLedger, type ConversionServiceDeps } from './service.js';
import { payLedgerOver } from '../ledger-client.js';
import { createMemoryConversionVenue, type ConversionVenue, type MemoryFill } from './venue.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const RATE = parseAmount('1');
const HUNDRED = parseAmount('100');

function asUser(userId: string): Principal {
  return {
    userId,
    sub: userId,
    sid: randomUUID(),
    scopes: ['pay:read', 'pay:write', 'pay:payout'],
    mfa: true,
    tier: 'full',
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

describe('W6 USD to USDT conversion', () => {
  let db: TestDatabase;
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is unset; conversion tests need the assigned Postgres');

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'pay', url, migrations });
    await db.sql`
      INSERT INTO pay.venue_registry (venue_id, display_name, mode, priority, enabled, min_order, max_order, supported_pairs, updated_by)
      VALUES ('binance-spot', 'Binance testnet', 'testnet', 0, true, '0.01', '1000000', '["USD/USDT"]'::jsonb, 'w6-test')
    `;
    await db.sql`
      INSERT INTO pay.control_pricing_rules (layer, scope_id, asset_code, bands, spread_bps, rounding_beneficiary, version, created_by)
      VALUES ('global', '', 'USD', '[{"fromAmount":"0","feeBps":0,"flatFee":null}]'::jsonb, NULL, 'merchant', 1, 'w6-test')
    `;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  });

  afterEach(async () => {
    await db.sql`UPDATE pay.halts SET halted = false WHERE halted`;
    await db.sql`DELETE FROM pay.conversion_late_fill_books`;
    await db.sql`DELETE FROM pay.conversion_late_fill_acks`;
    await db.sql`DELETE FROM pay.conversion_resolve_proposals`;
    await db.sql`DELETE FROM pay.conversion_audit`;
    await db.sql`DELETE FROM pay.conversion_orders`;
    await db.sql`DELETE FROM pay.conversion_quotes`;
  });

  async function merchant(): Promise<{ userId: string; merchantId: string; settlementId: string; caller: Principal }> {
    const userId = randomUUID();
    const rows = await db.sql<Array<{ id: string }>>`
      INSERT INTO pay.merchants (user_id, status, pricing) VALUES (${userId}, 'active', '{"feeBps":0}'::jsonb) RETURNING id
    `;
    const merchantId = rows[0]!.id;
    const settlements = await db.sql<Array<{ id: string }>>`
      INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status)
      VALUES (${merchantId}, ${randomUUID()}, 'USD', 100, 0, 100, 'posted') RETURNING id
    `;
    return { userId, merchantId, settlementId: settlements[0]!.id, caller: asUser(userId) };
  }

  async function fund(ledger: MemoryLedgerBook, merchantId: string, amount: Amount = HUNDRED): Promise<void> {
    await ledger.post(
      recipes.paymentCapture({
        paymentId: randomUUID(),
        merchantId,
        assetId: 'USD',
        amount,
        rail: 'card-sandbox',
        railRef: randomUUID(),
      }),
    );
  }

  function guards(env: Record<string, string> = {}) {
    return composeGuards(
      createW5HaltsGuards({
        sql: db.sql,
        env,
        conversionInventory: createConversionInventory(db.sql),
      }),
    );
  }

  function service(
    venue: ConversionVenue,
    extra: Partial<Omit<ConversionServiceDeps, 'ledger'>> & { ledger?: MemoryLedgerBook | ConversionLedger } = {},
  ): ConversionService {
    const ledger = extra.ledger
      ? 'postRecipe' in extra.ledger
        ? extra.ledger
        : payLedgerOver(extra.ledger)
      : payLedgerOver(new MemoryLedger());
    return new ConversionService({
      sql: db.sql,
      ledger,
      guards: extra.guards ?? guards(),
      venue,
      registries: createRegistryReader(db.sql),
      slippageBps: extra.slippageBps === undefined ? 0 : extra.slippageBps,
      placingMaxAgeMs: extra.placingMaxAgeMs === undefined ? null : extra.placingMaxAgeMs,
      now: extra.now,
      afterPlace: extra.afterPlace,
    });
  }

  function memory(
    fill?: (request: PlaceOrderRequest) => MemoryFill,
    expiresInMs = 60_000,
    commission: Amount = 0n,
    extra: Partial<Parameters<typeof createMemoryConversionVenue>[0]> = {},
  ) {
    return createMemoryConversionVenue({
      bid: RATE,
      ask: RATE,
      commission,
      expiresAt: (now) => new Date(now.getTime() + expiresInMs),
      fill,
      ...extra,
    });
  }

  const full: MemoryFill = { status: 'filled', filled: HUNDRED, averagePrice: RATE };

  it('never credits merchant spendable to-asset on a below-floor fill even when a spend runs after every post', async () => {
    const who = await merchant();
    const ledger = new MemoryLedger();
    await fund(ledger, who.merchantId);
    const startingUsdt = parseAmount('10');
    await ledger.post(
      recipes.deposit({
        userId: who.userId,
        assetId: 'USDT',
        amount: startingUsdt,
        rail: 'crypto-native',
        railRef: `seed-${randomUUID()}`,
      }),
    );

    const base = payLedgerOver(ledger);
    const observedUsdt: Amount[] = [];
    const observedFees: Amount[] = [];
    let spentExcess = 0n;
    const probingLedger: ConversionLedger = {
      ...base,
      postRecipe: async (call) => {
        const res = await base.postRecipe(call);
        const avail = (await ledger.balance(userAvailable(who.userId, 'USDT'))).amount;
        const fees = (await ledger.balance(houseFees('pay', 'USDT'))).amount;
        observedUsdt.push(avail);
        observedFees.push(fees);
        if (avail > startingUsdt) {
          const excess = avail - startingUsdt;
          spentExcess += excess;
          await ledger.post(
            recipes.withdrawHold({
              withdrawalId: `race-${observedUsdt.length}-${randomUUID()}`,
              userId: who.userId,
              assetId: 'USDT',
              amount: excess,
              rail: 'crypto-native',
            }),
          );
        }
        return res;
      },
    };
    const venue = memory(() => ({
      status: 'partially_filled',
      filled: parseAmount('50'),
      averagePrice: RATE,
      feePaid: parseAmount('1'),
      feeAsset: 'USDT',
    }));
    const svc = service(venue, { ledger: probingLedger });
    const quote = await svc.quote(who.caller, {
      merchantId: who.merchantId,
      settlementId: who.settlementId,
      fromAsset: 'USD',
      toAsset: 'USDT',
      fromAmount: '100',
    });

    let order: Awaited<ReturnType<ConversionService['execute']>> | null = null;
    let execError: unknown = null;
    try {
      order = await svc.execute(who.caller, { requestId: randomUUID(), quoteId: quote.quoteId });
    } catch (error) {
      execError = error;
    }

    expect(spentExcess, 'below-floor fill must never credit spendable target asset').toBe(0n);
    expect(
      observedUsdt.every((amount) => amount <= startingUsdt),
      'merchant userAvailable must never exceed pre-fill balance during a below-floor fill',
    ).toBe(true);
    expect(observedFees.every((amount) => amount === 0n)).toBe(true);
    expect(execError).toBeNull();
    expect(order?.status).toBe('reversed');
    expect(order?.failureCode).toBe('pay.conversion_below_minimum');
    expect((await ledger.balance(userAvailable(who.userId, 'USDT'))).amount).toBe(startingUsdt);
    expect((await ledger.balance(merchantClearing(who.merchantId, 'USD'))).amount).toBe(HUNDRED);
    expect((await ledger.balance(merchantClearingHold(who.merchantId, 'USD', order!.conversionId))).amount).toBe(0n);
    expect((await ledger.balance(houseFees('pay', 'USDT'))).amount).toBe(0n);
    expect((await ledger.balance(venueBoundary('binance-spot', 'USD'))).amount).toBe(parseAmount('50'));
    expect((await ledger.balance(venueBoundary('binance-spot', 'USDT'))).amount).toBe(parseAmount('-49'));
    expect((await ledger.balance(conversionInventory('USD'))).amount).toBe(parseAmount('-50'));
    expect((await ledger.balance(conversionInventory('USDT'))).amount).toBe(parseAmount('49'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('keeps merchant to-asset untouched if the process stops after the first below-floor post and reconciles cleanly', async () => {
    const who = await merchant();
    const ledger = new MemoryLedger();
    await fund(ledger, who.merchantId);
    const startingUsdt = parseAmount('10');
    await ledger.post(
      recipes.deposit({
        userId: who.userId,
        assetId: 'USDT',
        amount: startingUsdt,
        rail: 'crypto-native',
        railRef: `seed-crash-${randomUUID()}`,
      }),
    );

    const base = payLedgerOver(ledger);
    let failNextFillPost = true;
    const crashingLedger: ConversionLedger = {
      ...base,
      postRecipe: async (call) => {
        const res = await base.postRecipe(call);
        if (failNextFillPost && (call.recipe === 'fxConversion' || call.recipe === 'fxConversionReverse')) {
          failNextFillPost = false;
          throw new Error('simulated crash after first fill post');
        }
        return res;
      },
    };
    const venue = memory(() => ({
      status: 'partially_filled',
      filled: parseAmount('50'),
      averagePrice: RATE,
      feePaid: parseAmount('1'),
      feeAsset: 'USDT',
    }));
    const svc = service(venue, { ledger: crashingLedger });
    const quote = await svc.quote(who.caller, {
      merchantId: who.merchantId,
      settlementId: who.settlementId,
      fromAsset: 'USD',
      toAsset: 'USDT',
      fromAmount: '100',
    });
    const requestId = randomUUID();
    await expect(svc.execute(who.caller, { requestId, quoteId: quote.quoteId })).rejects.toThrow(/simulated crash/);

    const afterCrashUsdt = (await ledger.balance(userAvailable(who.userId, 'USDT'))).amount;
    expect(afterCrashUsdt, 'merchant userAvailable must stay at pre-fill balance after crash').toBe(startingUsdt);

    // Merchant spends their entire available USDT while the conversion is un-marked.
    await ledger.post(
      recipes.withdrawHold({
        withdrawalId: `crash-spend-${randomUUID()}`,
        userId: who.userId,
        assetId: 'USDT',
        amount: afterCrashUsdt,
        rail: 'crypto-native',
      }),
    );
    expect((await ledger.balance(userAvailable(who.userId, 'USDT'))).amount).toBe(0n);

    // Reconcile retries booking and finishes cleanly as reversed without touching userAvailable.
    const recovered = await svc.execute(who.caller, { requestId, quoteId: quote.quoteId });
    expect(recovered.status).toBe('reversed');
    expect(recovered.failureCode).toBe('pay.conversion_below_minimum');
    expect((await ledger.balance(userAvailable(who.userId, 'USDT'))).amount).toBe(0n);
    expect((await ledger.balance(merchantClearing(who.merchantId, 'USD'))).amount).toBe(HUNDRED);
    expect((await ledger.balance(merchantClearingHold(who.merchantId, 'USD', recovered.conversionId))).amount).toBe(0n);
    expect((await ledger.balance(houseFees('pay', 'USDT'))).amount).toBe(0n);
    expect((await ledger.balance(conversionInventory('USD'))).amount).toBe(parseAmount('-50'));
    expect((await ledger.balance(conversionInventory('USDT'))).amount).toBe(parseAmount('49'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  const bodyOf = (who: { merchantId: string; settlementId: string }, fromAmount: string) => ({
    merchantId: who.merchantId,
    settlementId: who.settlementId,
    fromAsset: 'USD' as const,
    toAsset: 'USDT' as const,
    fromAmount,
  });

  async function absentResolved(): Promise<{
    who: { userId: string; merchantId: string; settlementId: string; caller: Principal };
    ledger: MemoryLedger;
    svc: ConversionService;
    orderId: string;
    clientOrderId: string;
    claimMs: number;
    setNow: (ms: number) => void;
    nowMs: () => number;
    calls: { n: number };
    plant: (order: VenueOrder | null) => void;
  }> {
    const who = await merchant();
    const ledger = new MemoryLedger();
    await fund(ledger, who.merchantId);
    const venue = memory(() => full);
    let nowMs = Date.now();
    let planted: VenueOrder | null = null;
    const calls = { n: 0 };
    const innerOrder = venue.fetchOrder.bind(venue);
    const innerClosed = venue.fetchClosedOrder.bind(venue);
    venue.fetchOrder = async (symbol, clientOrderId) => {
      calls.n += 1;
      return planted ? null : innerOrder(symbol, clientOrderId);
    };
    venue.fetchClosedOrder = async (symbol, clientOrderId, window) => {
      calls.n += 1;
      if (planted) return planted;
      return innerClosed(symbol, clientOrderId, window);
    };
    const svc = service(venue, { ledger, placingMaxAgeMs: 60_000, now: () => new Date(nowMs) });
    const quote = await svc.quote(who.caller, bodyOf(who, '100'));
    venue.refuseNext(new Error('venue timeout'));
    const requestId = randomUUID();
    await expect(svc.execute(who.caller, { requestId, quoteId: quote.quoteId })).rejects.toThrow(/venue timeout/);
    const claimed = await db.sql<Array<{ id: string; placing_at: Date; client_order_id: string }>>`
      SELECT id, placing_at, client_order_id FROM pay.conversion_orders WHERE request_id = ${requestId}
    `;
    const claimMs = new Date(claimed[0]!.placing_at).getTime();
    nowMs = claimMs + 20 * 60 * 1000;
    const proposal = await svc.proposeResolve(randomUUID(), {
      requestId: randomUUID(),
      conversionId: claimed[0]!.id,
      reason: 'no order',
    });
    nowMs = claimMs + 26 * 60 * 1000;
    const released = await svc.confirmResolve(randomUUID(), {
      requestId: proposal.requestId,
      decision: 'confirm',
      reason: 'second miss',
      expectedChangeHash: proposal.changeHash!,
    });
    expect(released.order?.failureCode).toBe('pay.conversion_resolve_absent');
    calls.n = 0;
    return {
      who,
      ledger,
      svc,
      orderId: claimed[0]!.id,
      clientOrderId: claimed[0]!.client_order_id,
      claimMs,
      setNow: (ms) => {
        nowMs = ms;
      },
      nowMs: () => nowMs,
      calls,
      plant: (order) => {
        planted = order;
      },
    };
  }

  function plantedFill(clientOrderId: string, claimMs: number, filled: Amount = HUNDRED): VenueOrder {
    return {
      venueId: 'binance-spot',
      venueOrderId: 'late-book',
      clientOrderId,
      symbol: 'USD/USDT',
      side: 'sell',
      type: 'limit',
      price: RATE,
      amount: HUNDRED,
      filled,
      remaining: 0n,
      averagePrice: RATE,
      status: 'filled',
      feePaid: 0n,
      feeAsset: null,
      createdAt: new Date(claimMs),
      observedAt: new Date(claimMs),
    };
  }
});
