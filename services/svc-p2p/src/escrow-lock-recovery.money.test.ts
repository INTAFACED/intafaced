/**
 * Money invariant tests for recovering a `created` trade after an
 * unanswered `escrowLock` attempt once the seller's funds are short.
 *
 * Covers:
 *   1. Unanswered first attempt + later funds refusals -> once
 *      `POST_IN_FLIGHT_BOUND_SECONDS` passes and `p2p.escrow.lock:<tradeId>`
 *      reads absent, the trade is voided, ad inventory returns, and the sweep
 *      clears it on the first pass after the bound.
 *   2. Key reads present past the bound -> `ensureEscrowed` advances the trade
 *      to `escrowed` (emitting `p2pEscrowLocked` and setting `escrowedAt`)
 *      instead of voiding, and `unwind` refunds the locked escrow pot so seller
 *      funds are never stranded.
 *   3. Repeated definitive funds refusals inside the bound do not push the
 *      in-flight timestamp forward forever (30s sweep cadence still converges).
 *   4. Inside `POST_IN_FLIGHT_BOUND_SECONDS`, an absent key never voids (both
 *      application check and database trigger refuse).
 *   5. A `getTxByKey` outage/error past the bound never voids; recovery after
 *      the outage voids cleanly.
 *   6. A later unknown/timeout failure DOES extend the in-flight bound from
 *      that newer attempt.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { testPostgres } from '@intafaced/db/test-postgres';
import { MemoryEventBus } from '@intafaced/events';
import {
  formatAmount,
  MemoryLedger,
  parseAmount as amt,
  POST_IN_FLIGHT_BOUND_SECONDS,
  recipes,
  tradeEscrowAccount,
  userAvailable,
} from '@intafaced/ledger-client';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { createLedgerClient, p2pLedgerOver } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';
import { P2pService } from './p2p-service.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-p2p-lock-recovery-secret-32chars!';
const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const DEADLINES = {
  escrowSeconds: 120,
  paymentSeconds: 900,
  releaseSeconds: 1800,
  disputeSeconds: 604_800,
  escalationRecheckSeconds: 3_600,
};

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_p2p_lock_recovery_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('P2P escrow lock recovery past POST_IN_FLIGHT_BOUND_SECONDS (#12415)', () => {
  let db: TestDatabase;
  let stopAdmin: () => Promise<void> = async () => undefined;
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let instruments: InstrumentService;
  let hasAttemptedAtColumn = false;

  beforeAll(async () => {
    const admin = await openAdmin();
    stopAdmin = admin.stop;
    db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
    const cols = await db.sql`
      SELECT column_name
        FROM information_schema.columns
       WHERE table_schema = 'p2p'
         AND table_name = 'p2p_trades'
         AND column_name = 'escrow_lock_attempted_at'
    `;
    hasAttemptedAtColumn = cols.length === 1;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await stopAdmin();
  }, 30_000);

  beforeEach(async () => {
    await db.truncateAll();
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    instruments = new InstrumentService(db.sql);
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Bank transfer (test fixture)',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    await instruments.createInstrument({
      ownerId: SELLER,
      methodId: 'sepa',
      country: 'DE',
      fiatCurrency: 'USD',
      label: 'Seller USD account',
      details: { account_reference: `ref-${SELLER}` },
      instrumentId: '66666666-6666-4666-8666-666666666666',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function serviceWith(client: ConstructorParameters<typeof P2pService>[1]): P2pService {
    return new P2pService(db.sql, client, bus, {
      instruments,
      feeBps: 100,
      referencePrices: { price: async () => null },
      deadlines: DEADLINES,
    });
  }

  async function fundSeller(amount: string, ref = randomUUID()): Promise<void> {
    await ledger.post(
      recipes.deposit({
        userId: SELLER,
        assetId: 'USDT',
        amount: amt(amount),
        rail: 'test',
        railRef: `deposit:${ref}`,
      }),
    );
  }

  async function drainSeller(amount: string, ref = randomUUID()): Promise<void> {
    await ledger.post(
      recipes.withdrawHold({
        withdrawalId: ref,
        userId: SELLER,
        assetId: 'USDT',
        amount: amt(amount),
        rail: 'test',
      }),
    );
  }

  async function createSellOffer(service: P2pService, total = '500') {
    return service.createOffer({
      makerId: SELLER,
      side: 'sell',
      asset: 'USDT',
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: amt('1'),
      minAmt: amt('10'),
      maxAmt: amt(total),
      totalAmt: amt(total),
      methods: ['sepa'],
    });
  }

  async function ageTradeAttempt(tradeId: string, ageSeconds: number): Promise<void> {
    await db.sql`
      UPDATE p2p.p2p_trades
         SET deadline_at = now() - make_interval(secs => ${ageSeconds})
       WHERE id = ${tradeId}
    `;
    if (hasAttemptedAtColumn) {
      await db.sql`
        UPDATE p2p.p2p_trades
           SET escrow_lock_attempted_at = now() - make_interval(secs => ${ageSeconds})
         WHERE id = ${tradeId}
      `;
    }
  }

  it('voids a created trade and returns ad inventory once POST_IN_FLIGHT_BOUND_SECONDS passes and the lock key reads absent', async () => {
    await fundSeller('500');
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, SECRET, calls);
    let dropFirstLock = true;
    vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/trpc/postRecipe' && dropFirstLock) {
        dropFirstLock = false;
        throw new Error('simulated timeout before ledger booked');
      }
      return baseDoor(input, init);
    }) as typeof fetch);

    const service = serviceWith(createLedgerClient('http://ledger.test', SECRET));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    // Attempt 1: goes unanswered and never books on the ledger.
    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated timeout/,
    );

    expect((await service.getTrade(tradeId)).status).toBe('created');
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('0');

    // Seller's balance drops below 500 USDT.
    await drainSeller('400');

    // Attempt 2 (inside the in-flight bound): refused for funds -> stays created & uncertain.
    await expect(service.cancelTrade(tradeId, BUYER)).rejects.toMatchObject({ code: 'p2p.escrow_lock_uncertain' });
    expect((await service.getTrade(tradeId)).status).toBe('created');
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('0');

    // Sweep while still inside the bound keeps failing (does not prematurely void).
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS - 30);
    const insideBound = await service.sweepDeadlines(undefined, 100);
    expect(insideBound.failed).toBe(1);
    expect(insideBound.failures[0]?.tradeId).toBe(tradeId);
    expect((await service.getTrade(tradeId)).status).toBe('created');
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('0');

    // Once POST_IN_FLIGHT_BOUND_SECONDS has elapsed since the last uncertain attempt,
    // the lock key reads absent -> trade is voided and ad inventory returns.
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS + 5);
    const afterBound = await service.sweepDeadlines(undefined, 100);
    expect(afterBound.failed).toBe(0);
    expect(afterBound.failures).toEqual([]);
    expect(afterBound.swept).toBe(1);

    const resolved = await service.getTrade(tradeId);
    expect(resolved.status).toBe('cancelled');
    expect(resolved.resolution).toBe('voided');
    expect(resolved.escrowedAt).toBeNull();
    expect(resolved.settledAt).not.toBeNull();
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('500');
    expect(bus.emitted('p2pEscrowLocked')).toHaveLength(0);
    expect(calls.some((c) => c.path === '/trpc/txByKey' && c.body.idempotencyKey === `p2p.escrow.lock:${tradeId}`)).toBe(true);

    // Subsequent sweeps no longer see or fail on this trade.
    const nextPass = await service.sweepDeadlines(undefined, 100);
    expect(nextPass).toEqual({ swept: 0, failed: 0, escalated: 0, failures: [] });

    // Books stay exact: nothing locked, seller retains the remaining 100 USDT.
    expect(formatAmount((await ledger.balance(tradeEscrowAccount(SELLER, 'USDT', tradeId))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(userAvailable(SELLER, 'USDT'))).amount)).toBe('100');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  });

  it('advances to escrowed (and refunds on unwind) instead of voiding when the lock key reads present past the bound', async () => {
    await fundSeller('500');
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, SECRET, calls);
    let dropFirstLock = true;
    vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/trpc/postRecipe' && dropFirstLock) {
        dropFirstLock = false;
        throw new Error('simulated timeout before ledger booked');
      }
      return baseDoor(input, init);
    }) as typeof fetch);

    const service = serviceWith(createLedgerClient('http://ledger.test', SECRET));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    // Attempt 1 times out at the caller.
    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated timeout/,
    );

    // Seller drains balance, attempt 2 fails insufficient funds -> uncertain.
    await drainSeller('400');
    await expect(service.cancelTrade(tradeId, SELLER)).rejects.toMatchObject({ code: 'p2p.escrow_lock_uncertain' });

    // Meanwhile the seller gets funded and the delayed attempt 1 actually books on the ledger.
    await fundSeller('400');
    await ledger.post(
      recipes.escrowLock({
        tradeId,
        sellerId: SELLER,
        buyerId: BUYER,
        assetId: 'USDT',
        amount: amt('500'),
      }),
    );
    expect(formatAmount((await ledger.balance(tradeEscrowAccount(SELLER, 'USDT', tradeId))).amount)).toBe('500');
    expect(formatAmount((await ledger.balance(userAvailable(SELLER, 'USDT'))).amount)).toBe('0');

    // Past POST_IN_FLIGHT_BOUND_SECONDS: key reads present -> advances to escrowed, then unwind refunds it.
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS + 5);
    const lockPostsBefore = calls.filter((c) => c.path === '/trpc/postRecipe' && c.body.recipe === 'escrowLock').length;

    const swept = await service.sweepDeadlines(undefined, 100);
    expect(swept.failed).toBe(0);
    expect(swept.failures).toEqual([]);
    expect(swept.swept).toBe(1);

    const resolved = await service.getTrade(tradeId);
    expect(resolved.status).toBe('cancelled');
    expect(resolved.resolution).toBe('refunded');
    expect(resolved.escrowedAt).not.toBeNull();
    expect(resolved.settledAt).not.toBeNull();
    expect(bus.emitted('p2pEscrowLocked')).toHaveLength(1);
    expect(bus.emitted('p2pEscrowRefunded')).toHaveLength(1);
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('500');

    // Resolved via txByKey + txById without posting another escrowLock.
    expect(calls.some((c) => c.path === '/trpc/txByKey' && c.body.idempotencyKey === `p2p.escrow.lock:${tradeId}`)).toBe(true);
    expect(calls.some((c) => c.path === '/trpc/txById')).toBe(true);
    expect(calls.filter((c) => c.path === '/trpc/postRecipe' && c.body.recipe === 'escrowLock').length).toBe(lockPostsBefore);

    // Locked funds were refunded to the seller, never stranded.
    expect(formatAmount((await ledger.balance(tradeEscrowAccount(SELLER, 'USDT', tradeId))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(userAvailable(SELLER, 'USDT'))).amount)).toBe('500');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  });

  it('does not reset the in-flight clock on repeated definitive funds refusals during periodic sweeps', async () => {
    await fundSeller('500');
    let dropFirstLock = true;
    const origPost = ledger.post.bind(ledger);
    ledger.post = async (req) => {
      if (dropFirstLock && req.reason === 'p2p.escrow.lock') {
        dropFirstLock = false;
        throw new Error('simulated timeout');
      }
      return origPost(req);
    };

    const service = serviceWith(p2pLedgerOver(ledger));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated timeout/,
    );

    await drainSeller('400');

    // Place attempt 1 at 360s ago (inside the 420s bound).
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS - 60);
    const beforeAttemptedAt = hasAttemptedAtColumn
      ? (await db.sql`SELECT escrow_lock_attempted_at AS at FROM p2p.p2p_trades WHERE id = ${tradeId}`)[0]?.at
      : null;

    // Periodic sweep inside the bound gets a definitive funds refusal.
    const pass1 = await service.sweepDeadlines(undefined, 100);
    expect(pass1.failed).toBe(1);
    expect((await service.getTrade(tradeId)).status).toBe('created');

    if (hasAttemptedAtColumn) {
      const afterAttemptedAt = (await db.sql`SELECT escrow_lock_attempted_at AS at FROM p2p.p2p_trades WHERE id = ${tradeId}`)[0]?.at;
      // The definitive funds refusal is not in flight, so the clock stays at attempt 1's time.
      expect(afterAttemptedAt?.getTime()).toBe(beforeAttemptedAt?.getTime());
    }
  });

  it('refuses to void on a getTxByKey outage past the bound, and voids cleanly once the ledger recovers', async () => {
    await fundSeller('500');
    const baseDoor = fakeLedgerDoor(ledger, SECRET);
    let dropFirstLock = true;
    let failTxByKey = true;
    vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/trpc/postRecipe' && dropFirstLock) {
        dropFirstLock = false;
        throw new Error('simulated timeout');
      }
      if (path === '/trpc/txByKey' && failTxByKey) {
        return new Response(JSON.stringify({ message: 'ledger unavailable' }), { status: 503 });
      }
      return baseDoor(input, init);
    }) as typeof fetch);

    const service = serviceWith(createLedgerClient('http://ledger.test', SECRET));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated timeout/,
    );

    await drainSeller('400');
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS + 10);

    // Outage on getTxByKey -> must NOT void.
    const duringOutage = await service.sweepDeadlines(undefined, 100);
    expect(duringOutage.failed).toBe(1);
    expect((await service.getTrade(tradeId)).status).toBe('created');
    expect((await service.getTrade(tradeId)).resolution).toBeNull();
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('0');

    // Once getTxByKey recovers and reads absent, the next sweep voids cleanly.
    failTxByKey = false;
    const recovered = await service.sweepDeadlines(undefined, 100);
    expect(recovered.failed).toBe(0);
    expect(recovered.swept).toBe(1);
    expect((await service.getTrade(tradeId)).resolution).toBe('voided');
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('500');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  });

  it('extends the in-flight bound when a later retry fails with an unknown error rather than a definitive funds refusal', async () => {
    await fundSeller('500');
    let failLockWithTimeout = 2;
    const origPost = ledger.post.bind(ledger);
    ledger.post = async (req) => {
      if (failLockWithTimeout > 0 && req.reason === 'p2p.escrow.lock') {
        failLockWithTimeout--;
        throw new Error('simulated network timeout');
      }
      return origPost(req);
    };

    const service = serviceWith(p2pLedgerOver(ledger));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    // Attempt 1 times out.
    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated network timeout/,
    );

    // Attempt 2 runs while inside the bound and ALSO times out -> must push the in-flight clock forward.
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS - 30);
    const before = hasAttemptedAtColumn
      ? (await db.sql`SELECT escrow_lock_attempted_at AS at FROM p2p.p2p_trades WHERE id = ${tradeId}`)[0]?.at
      : null;

    const pass = await service.sweepDeadlines(undefined, 100);
    expect(pass.failed).toBe(1);
    expect((await service.getTrade(tradeId)).status).toBe('created');

    if (hasAttemptedAtColumn) {
      const after = (await db.sql`SELECT escrow_lock_attempted_at AS at FROM p2p.p2p_trades WHERE id = ${tradeId}`)[0]?.at;
      expect(before).toBeInstanceOf(Date);
      expect(after).toBeInstanceOf(Date);
      expect((after as Date).getTime()).toBeGreaterThan((before as Date).getTime());
    }

    // Even after draining funds, a fresh attempt cannot void yet because attempt 2's bound just started.
    await drainSeller('400');
    await expect(service.cancelTrade(tradeId, SELLER)).rejects.toMatchObject({ code: 'p2p.escrow_lock_uncertain' });
    expect((await service.getTrade(tradeId)).status).toBe('created');
  });

  it('allows cancelTrade to void past POST_IN_FLIGHT_BOUND_SECONDS when absent, while DB trigger blocks premature SQL void', async () => {
    await fundSeller('500');
    let dropFirstLock = true;
    const origPost = ledger.post.bind(ledger);
    ledger.post = async (req) => {
      if (dropFirstLock && req.reason === 'p2p.escrow.lock') {
        dropFirstLock = false;
        throw new Error('simulated timeout');
      }
      return origPost(req);
    };

    const service = serviceWith(p2pLedgerOver(ledger));
    const offer = await createSellOffer(service, '500');
    const tradeId = randomUUID();

    await expect(service.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('500'), method: 'sepa', tradeId })).rejects.toThrow(
      /simulated timeout/,
    );

    await drainSeller('400');
    await expect(service.cancelTrade(tradeId, BUYER)).rejects.toMatchObject({ code: 'p2p.escrow_lock_uncertain' });

    // Inside the bound, even direct SQL voiding is rejected by the database trigger.
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS - 15);
    await expect(
      db.sql`
        UPDATE p2p.p2p_trades
           SET status = 'cancelled', resolution = 'voided', resolved_at = now(), deadline_at = NULL
         WHERE id = ${tradeId}
      `,
    ).rejects.toThrow(/unresolved escrow lock attempts/);

    // Past the bound, cancelTrade voids cleanly and returns ad inventory without penalizing the buyer.
    await ageTradeAttempt(tradeId, POST_IN_FLIGHT_BOUND_SECONDS + 5);
    const cancelled = await service.cancelTrade(tradeId, BUYER);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.resolution).toBe('voided');
    expect(cancelled.resolutionReason).not.toMatch(/^buyer\./);
    expect(cancelled.settledAt).not.toBeNull();
    expect(formatAmount((await service.getOffer(offer.id)).remainingAmt)).toBe('500');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  });
});
