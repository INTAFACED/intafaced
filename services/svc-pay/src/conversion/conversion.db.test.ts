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

import { type PlaceOrderRequest } from '@intafaced/venue-contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { composeGuards } from '../seams/guards.js';
import { createW5HaltsGuards } from '../seams/slots/w5-halts.js';
import { createRegistryReader } from '../registries/read-api.js';
import { createConversionInventory } from './inventory.js';
import { ConversionService, type ConversionLedger, type ConversionServiceDeps } from './service.js';
import { payLedgerOver } from '../ledger-client.js';
import { createMemoryConversionVenue, readConversionConfig, type ConversionVenue, type MemoryFill } from './venue.js';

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
});

describe('conversion boot config', () => {
  // Catches: the sandbox conversion venue booting against a non-testnet REST base, i.e. a live exchange; the base is a free-form env string, so types, schemas and lint pass, and no existing test reads the boot config.
  it('boots only against a known testnet REST base', () => {
    const sandbox = { PAY_CONVERSION_MODE: 'sandbox' };
    expect(readConversionConfig({ ...sandbox, PAY_CONVERSION_REST_BASE: 'https://testnet.binance.vision' }).restBase).toBe(
      'https://testnet.binance.vision',
    );
    expect(readConversionConfig({ ...sandbox, PAY_CONVERSION_REST_BASE: 'https://api-testnet.bybit.com' }).restBase).toBe(
      'https://api-testnet.bybit.com',
    );
    for (const live of ['https://api.binance.com', 'https://api.bybit.com', 'not a url']) {
      expect(() => readConversionConfig({ ...sandbox, PAY_CONVERSION_REST_BASE: live })).toThrow(
        'pay.conversion_live_refused: PAY_CONVERSION_REST_BASE is not a known venue testnet host',
      );
    }
  });
});
