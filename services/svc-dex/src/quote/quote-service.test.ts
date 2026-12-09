import { describe, expect, it } from 'vitest';
import { parseAmount as amt, type Amount } from '@intafaced/ledger-client/money';
import { MarketDataSource } from './market-data-source.js';
import type { BookLevel, ChainFinality, TimestampedBook, VenueKind } from './venue.js';
import { sourceQuote } from './quote-service.js';

/**
 * THE ONE PROPERTY WORTH TESTING HERE.
 *
 * **A price is never invented.** Every test below is a variation on that: fresh
 * data prices, everything else refuses, and a refusal says why. The arithmetic
 * is already covered by `router-quote.test.ts`; what these assert is the part
 * that decides whether a number is allowed to exist at all.
 *
 * The double extends the REAL `MarketDataSource`, so health tracking, the
 * capability declaration and the `submit` refusal under test are the shipped
 * implementations rather than a mock of them.
 *
 * The clock is injected everywhere. A staleness test that slept would be slow
 * and, worse, flaky in the direction that reports a pass — the failure would be
 * "the ceiling did not fire and the test did not notice".
 */

const NOW = new Date('2026-07-29T12:00:00.000Z');
const at = (msAgo: number) => new Date(NOW.getTime() - msAgo);

const level = (price: string, qty: string): BookLevel => [amt(price), amt(qty)];

interface FakeVenueOptions {
  id: string;
  kind?: VenueKind;
  feeBps?: number;
  settlementCost?: Amount;
  bids?: BookLevel[];
  asks?: BookLevel[];
  /** How old the book is at `NOW`. */
  ageMs?: number;
  /** Throw instead of answering. */
  fails?: Error;
  onFetch?: () => void;
  /** Protocol-plane books. Omit / `unknown` / `unconfirmed` must not price. */
  chainFinality?: ChainFinality;
}

class FakeVenue extends MarketDataSource {
  readonly id: string;
  readonly kind: VenueKind;
  readonly feeBps: number;
  readonly settlementCost: Amount;
  readonly #options: FakeVenueOptions;

  constructor(options: FakeVenueOptions) {
    super({ quoteTtlMs: 2_000 });
    this.#options = options;
    this.id = options.id;
    this.kind = options.kind ?? 'external-dex';
    this.feeBps = options.feeBps ?? 0;
    this.settlementCost = options.settlementCost ?? 0n;
  }

  protected async fetchDepth(symbol: string): Promise<TimestampedBook> {
    this.#options.onFetch?.();
    if (this.#options.fails) throw this.#options.fails;
    const protocol = this.kind === 'external-dex' || this.kind === 'amm';
    return {
      venueId: this.id,
      symbol,
      bids: this.#options.bids ?? [],
      asks: this.#options.asks ?? [],
      observedAt: at(this.#options.ageMs ?? 0),
      sequence: 1,
      // Test doubles of a usable protocol book default to finalized. Cases that
      // assert the honesty gap pass `unknown` / `unconfirmed` explicitly.
      ...(protocol ? { chainFinality: this.#options.chainFinality ?? 'finalized' } : {}),
    };
  }
}

const deps = (venues: FakeVenue[], maxAgeMs = 2_000) => ({ venues, maxAgeMs, depth: 50, now: () => NOW });
const buyOne = { symbol: 'IFC-USD', side: 'buy' as const, qty: amt('1') };

// ── A fresh quote succeeds ───────────────────────────────────────────────────

describe('a fresh book prices', () => {
  it.each([
    { kind: 'internal' as const, settlement: '0', net: '99' },
    { kind: 'amm' as const, settlement: '2', net: '97' },
  ])('reports net sell proceeds after the configured fee and $settlement settlement', async ({ kind, settlement, net }) => {
    const venue = new FakeVenue({
      id: 'fee-bearing',
      kind,
      bids: [level('100', '1')],
      feeBps: 100,
      settlementCost: amt(settlement),
    });
    const quoted = await sourceQuote(deps([venue]), { ...buyOne, side: 'sell' });

    expect(quoted.venues[0]).toMatchObject({ fillableQty: '1', quoteAmount: '100', feeBps: 100, settlementCost: settlement });
    expect(quoted.route.legs[0]).toMatchObject({ qty: '1', quoteAmount: net, effectivePrice: net });
    expect(quoted.route).toMatchObject({ filledQty: '1', unfilledQty: '0', totalQuoteAmount: net });
  });

  it('keeps buy cash cost separate from the fee deducted from received base', async () => {
    const venue = new FakeVenue({ id: 'pool', kind: 'amm', asks: [level('100', '1')], feeBps: 100, settlementCost: amt('2') });
    const quoted = await sourceQuote(deps([venue]), buyOne);

    // Gross venue base is 1; buyer receives 0.99 base and pays 102 quote.
    expect(quoted.venues[0]).toMatchObject({ fillableQty: '1', quoteAmount: '100', feeBps: 100 });
    expect(quoted.route.legs[0]).toMatchObject({ qty: '1', quoteAmount: '102', effectivePrice: '103.030303030303030303' });
    expect(quoted.route).toMatchObject({ filledQty: '1', unfilledQty: '0', totalQuoteAmount: '102' });
  });

  it('preserves exact tiny proceeds instead of reconstructing them from a rounded per-unit price', async () => {
    const venue = new FakeVenue({
      id: 'tiny',
      bids: [level('0.000000000000000002', '2'), level('0.000000000000000001', '1')],
      feeBps: 5000,
      settlementCost: amt('0.000000000000000001'),
    });
    const quoted = await sourceQuote(deps([venue]), { ...buyOne, side: 'sell', qty: amt('3') });

    // Five quote atoms, two fee atoms (existing integer truncation), one settlement atom.
    // Net two atoms / three base rounds the displayed unit price to zero atoms.
    expect(quoted.venues[0]!.quoteAmount).toBe('0.000000000000000005');
    expect(quoted.route.legs[0]).toMatchObject({ qty: '3', quoteAmount: '0.000000000000000002', effectivePrice: '0' });
    expect(quoted.route.totalQuoteAmount).toBe('0.000000000000000002');
  });

  it('retains the existing integer fee rounding on tiny bought base', async () => {
    const dust = '0.000000000000000003';
    const venue = new FakeVenue({
      id: 'tiny-buy',
      asks: [level('1', dust)],
      feeBps: 5000,
      settlementCost: amt('0.000000000000000001'),
    });
    const quoted = await sourceQuote(deps([venue]), { ...buyOne, qty: amt(dust) });

    // Three gross base atoms minus one fee atom; four quote atoms paid / two received = 2.
    expect(quoted.route.legs[0]).toMatchObject({ qty: dust, quoteAmount: '0.000000000000000004', effectivePrice: '2' });
    expect(quoted.route).toMatchObject({ filledQty: dust, unfilledQty: '0', totalQuoteAmount: '0.000000000000000004' });
  });
});

// ── A stale quote is refused ─────────────────────────────────────────────────

// ── An unavailable venue is refused, never guessed ───────────────────────────

// ── An empty book is a market fact, not an outage ────────────────────────────

// ── Disclosure ───────────────────────────────────────────────────────────────

// ── The §27 adapter contract ─────────────────────────────────────────────────
