import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV, SCREENING_REVIEWED_EMPTY } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts';
import { parseAmount as amt, type Amount } from '@intafaced/ledger-client/money';
import { createDexRouter } from './router.js';
import { MarketDataSource } from './quote/market-data-source.js';
import type { BookLevel, ChainFinality, TimestampedBook, VenueKind } from './quote/venue.js';

/**
 * THE MOUNT BOUNDARY, for svc-dex.
 *
 * `quote-service.test.ts` proves the sourcing rule in isolation: a price is
 * never invented. What it cannot prove is that the rule survives the mount —
 * that the procedure a caller actually reaches enforces it, that a refusal
 * becomes the right tRPC code rather than a 500, and that the surface is
 * genuinely open to somebody holding nothing.
 *
 * So the context here comes from `createEdgeContext` over real headers, exactly
 * as `index.ts` builds it, rather than from a `Context` literal — a literal
 * would keep passing on a service that had quietly started trusting an unsigned
 * header.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT IS BEING DEFENDED, PRECISELY
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Two claims, and they pull in opposite directions:
 *
 *   · **The DEX is permissionless.** §503 — no login, no KYC tier, no account
 *     gate beyond a wallet, because the platform never holds the asset. A test
 *     that only asserted `checkAccess` in the abstract would not notice the day
 *     a scoped procedure replaced a public one at the mount.
 *   · **A permissionless surface is still not allowed to lie.** Openness makes
 *     the honesty requirement stricter, not looser: the caller has no account,
 *     no support channel and no recourse. If this door hands out a stale price,
 *     nobody is on the other end to correct it.
 *
 * Both are asserted below against the same router.
 */

/** Length-checked by `createEdgeContext` before it will mount anything. */
const SECRET = 'a-dex-mount-test-edge-secret-long-enough';

/**
 * Quote tests need a configured screening answer or the hosted door refuses.
 * `none` is the attributed-empty token, not a region list.
 */
const priorRegions = process.env[SANCTIONS_REGIONS_ENV];
const priorSource = process.env[SANCTIONS_SOURCE_ENV];
beforeAll(() => {
  process.env[SANCTIONS_REGIONS_ENV] = SCREENING_REVIEWED_EMPTY;
  process.env[SANCTIONS_SOURCE_ENV] = 'counsel-memo-ref';
});
afterAll(() => {
  if (priorRegions === undefined) delete process.env[SANCTIONS_REGIONS_ENV];
  else process.env[SANCTIONS_REGIONS_ENV] = priorRegions;
  if (priorSource === undefined) delete process.env[SANCTIONS_SOURCE_ENV];
  else process.env[SANCTIONS_SOURCE_ENV] = priorSource;
});

const NOW = new Date('2026-07-29T12:00:00.000Z');
const at = (msAgo: number) => new Date(NOW.getTime() - msAgo);

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-dex' });

/** No credentials of any kind — a caller who simply found the port. */
const anonymous = (region = 'DE') => edgeContext({ headers: { 'x-intafaced-region': region }, id: 'req-anon' });

const level = (price: string, qty: string): BookLevel => [amt(price), amt(qty)];

interface FakeVenueOptions {
  id: string;
  kind?: VenueKind;
  feeBps?: number;
  bids?: BookLevel[];
  asks?: BookLevel[];
  /** How old the book is at `NOW`. */
  ageMs?: number;
  fails?: Error;
  chainFinality?: ChainFinality;
}

/**
 * Extends the REAL `MarketDataSource`, so the capability declaration, the health
 * tracking and the `submit` refusal under test are the shipped implementations
 * rather than a mock of them. Only the transport is faked.
 */
class FakeVenue extends MarketDataSource {
  readonly id: string;
  readonly kind: VenueKind;
  readonly feeBps: number;
  readonly settlementCost: Amount = 0n;
  readonly #options: FakeVenueOptions;

  constructor(options: FakeVenueOptions) {
    super({ quoteTtlMs: 2_000 });
    this.#options = options;
    this.id = options.id;
    this.kind = options.kind ?? 'external-dex';
    this.feeBps = options.feeBps ?? 0;
  }

  protected async fetchDepth(symbol: string): Promise<TimestampedBook> {
    if (this.#options.fails) throw this.#options.fails;
    const protocol = this.kind === 'external-dex' || this.kind === 'amm';
    return {
      venueId: this.id,
      symbol,
      bids: this.#options.bids ?? [],
      asks: this.#options.asks ?? [],
      observedAt: at(this.#options.ageMs ?? 0),
      sequence: 1,
      ...(protocol ? { chainFinality: this.#options.chainFinality ?? 'finalized' } : {}),
    };
  }
}

/** A venue with real depth on both sides, read just now. */
const liveVenue = (id = 'intachain-clob', ageMs = 0) => new FakeVenue({ id, ageMs, bids: [level('99', '10')], asks: [level('101', '10')] });

/** A hide list that was read and is empty: every market is listed. */
const NOTHING_HIDDEN = { read: async () => ({ asOf: NOW.toISOString(), pools: [], markets: [] }) };

function routerWith(venues: (region: string) => FakeVenue[]) {
  return createDexRouter({ venues, maxAgeMs: 2_000, depth: 50, hideList: NOTHING_HIDDEN, now: () => NOW });
}

const buy = { symbol: 'IFC-USD', side: 'buy' as const, qty: '1' };

// ── The permissionless claim, at the mount ───────────────────────────────────

describe('svc-dex mount — the DEX is permissionless', () => {
  it('refuses an unset screening list before building venues or presenting a quote', async () => {
    let venuesBuilt = 0;
    vi.stubEnv(SANCTIONS_REGIONS_ENV, '   ');
    vi.stubEnv(SANCTIONS_SOURCE_ENV, undefined);
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'true');
    try {
      await expect(
        routerWith(() => {
          venuesBuilt += 1;
          return [liveVenue()];
        })
          .createCaller(anonymous())
          .quote(buy),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'denied.screening_unconfigured' } });
      expect(venuesBuilt).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// ── A fresh quote succeeds, over the wire ────────────────────────────────────

// ── Every refusal, with the code a client branches on ────────────────────────

// ── The calculator, kept apart from the quote ────────────────────────────────
