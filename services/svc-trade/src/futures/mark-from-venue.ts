/**
 * Mark from §27 venue fabric public book (A-TRADE-VENUE-1 / venue.aggregation).
 *
 * Consumes `MarketDataAdapter.snapshotBook` — the credential-free public half
 * of packages/venue-adapter. Never invents a price:
 *   · unmapped marketId → null
 *   · empty / one-sided book → null
 *   · venue error / rate-limit / unreachable → null
 *
 * Quality is `mid` (two-sided book mid), not `index`. Liquidation consumers
 * already accept mid under the default MarkPolicy.
 *
 * Snapshot poll remains the default. When `TRADE_VENUE_MARK_STREAM` is on,
 * `index.ts` owns `MaintainedBook` lifecycle and this file mids the servable
 * top — it still does not invent a feed.
 *
 * OPEN, UNFIXED: THIS FILE POLLS A CONTRACT THAT REFUSES TO OFFER POLLING
 *
 * The sentence that used to stand here — "a single REST snapshot is enough for a
 * mark tick" — was not this file's call to make.
 * `packages/venue-contracts/src/adapter.ts` documents `snapshotBook` as *"used
 * ONCE to seed, and again after a gap"*, and states there is deliberately no
 * polling method because *"a fabric that could poll would poll, and a polled
 * book is a book with an unbounded and invisible age between reads."*
 *
 * `readBook` below calls `snapshotBook` on EVERY mark read: the 15-second
 * liquidation timer, every close, every valuation. That is the polling the
 * contract refuses to offer, reached by using the seeding method as one.
 *
 * It is the same finding as the `observedAt` one below seen from the other end —
 * a polled book's age is exactly what the discarded stamp was hiding — but
 * carrying the stamp only makes that age VISIBLE and gateable. It does not make
 * it small, and it does not make this call legal under the contract.
 *
 * The fix is `SequencedBookTracker` (`packages/venue-adapter/src/fabric/
 * sequenced-book.ts`, already written and already gap-checking): seed once with
 * `snapshotBook`, drive with `streamBook`, resnapshot on a detected gap, refuse
 * to serve while `desynced`, and mid the maintained top of book — whose
 * `observedAt` is then the last applied delta rather than the last poll. That is
 * a subscription lifecycle (ownership, reconnect, per-symbol trackers, clean
 * shutdown) and not a change to this function, so it is NOT done here and is
 * recorded rather than left implied. Until it lands, the staleness gates are the
 * only control there is: a book that stops updating now ages out of the
 * liquidation gate instead of being re-stamped fresh on every read.
 *
 * THIS MID USED TO BE SIZE-BLIND TOO
 *
 * `midFromVenueBook` and the `readBook` below both read `snap.bids[0][0]` — the
 * PRICE at each best level — and discarded `[1]`, the QUANTITY, entirely. It is
 * the same defect `bestFromDepth` had before c7dfb5e4, named in that PR's
 * "honestly unproven" section and deliberately left for this one.
 *
 * It is the WORSE half of the pair. `mark-from-depth.ts` could at least argue
 * that its book is ours: nobody can rest an order on the matching engine
 * without going through our order path. This book belongs to somebody else.
 * A thin listing on an external venue, a market the venue is delisting, an
 * hour when its market makers have pulled — none of those need an attacker and
 * none of them are within this platform's control. `snapshotBook` returns what
 * the venue publishes, and what the venue publishes at 03:00 on an illiquid
 * pair can be two orders worth a fraction of a cent.
 *
 * The rule is `mark-from-depth.ts`'s, imported rather than restated: a best
 * level worth less than `minBestLevelNotional` is read as ABSENT, one absent
 * side makes the book one-sided, and a one-sided book already had exactly one
 * honest answer here — `null`, at the top of this header, already written.
 *
 * REFUSING, NOT DOWNGRADING, for the reason `mark-from-depth.ts` argues at
 * length: a `last`-shaped downgrade still clears `acceptableForMarking`, so it
 * still reaches margin-call arithmetic and a trader's screen as though somebody
 * had quoted it. And on the preference chain in `futures-jobs.ts` a refusal is
 * not even an outage — `markSourcePrefer` falls through to matching depth,
 * which runs the same gate on its own book.
 *
 * THE NUMBERS ARE THE SAME NUMBERS, deliberately. See `DepthQuotePolicy`.
 *
 * AND SO IS THE RELATIVE ONE. `mark-from-depth.ts` grew a second, size-relative
 * requirement — a best level must carry a stated fraction of the POSITION whose
 * payout its mid would authorise — after an absolute floor was measured paying
 * 190,000 USDT out of the profit pot. That requirement is imported here through
 * the same `bestLevelIsQuotable`, for the same reason the floor was: this is
 * somebody else's book, on which we control neither the depth nor the resting
 * size, so if anything the argument is stronger. `authorisesSize` arrives on
 * `MarkRequest` and is threaded to the level check without being re-decided.
 */
import { formatAmount } from '@intafaced/ledger-client/money';
import type { MarketDataAdapter, BookTop } from '@intafaced/venue-contracts';
import {
  createVenueMarketDataAdapter as createVenueMarketDataAdapterFromFabric,
  type VenueMarketDataOptions,
} from '@intafaced/venue-adapter';
import type { MarkRequest, MarkSource, QuotedMarkSource } from './liquidation-tick.js';
import { markSourceFromBook, midFromBook } from './mark-source.js';
import {
  DEFAULT_DEPTH_QUOTE_POLICY,
  bestLevelIsQuotable,
  depthRequirement,
  type DepthQuotePolicy,
  type DepthQuoteRequirement,
} from './mark-from-depth.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForMarking, type MarkPolicy } from './mark-policy.js';

export type VenueSymbolResolver = (marketId: string) => string | null;

/** Top-of-book levels as the fabric hands them over: scaled-bigint pairs. */
interface VenueTopOfBook {
  bids: readonly (readonly [bigint, bigint])[];
  asks: readonly (readonly [bigint, bigint])[];
}

/**
 * Best bid/ask price strings from a venue snapshot, or null if the side is
 * empty — or too thin to be worth quoting, which this file treats as the same
 * thing, exactly as `bestFromDepth` does for the matching book.
 *
 * The requirement argument is REQUIRED and carries the position being priced —
 * the unsafe reading must not be the one you get by leaving an argument off, and
 * on this function the unsafe reading is now "size-blind about the payout" as
 * well as "size-blind about the level". Build it with `depthRequirement(size)`,
 * or `depthRequirement(null)` where the read authorises nothing.
 */
export function bestFromVenueBook(
  snapshot: VenueTopOfBook,
  requirement: DepthQuoteRequirement,
): { bestBid: string | null; bestAsk: string | null } {
  const side = (level: readonly [bigint, bigint] | undefined): string | null => {
    if (!level) return null;
    const [price, quantity] = level;
    if (typeof price !== 'bigint' || typeof quantity !== 'bigint') return null;
    return bestLevelIsQuotable(price, quantity, requirement) ? formatAmount(price) : null;
  };

  return { bestBid: side(snapshot.bids[0]), bestAsk: side(snapshot.asks[0]) };
}

/**
 * Mid from a venue book snapshot (top of book).
 * Null when either side is missing, or too thin to quote — never invents.
 */
export function midFromVenueBook(snapshot: VenueTopOfBook, requirement: DepthQuoteRequirement): string | null {
  const { bestBid, bestAsk } = bestFromVenueBook(snapshot, requirement);
  return midFromBook(bestBid, bestAsk);
}

/**
 * THE VENUE'S OWN OBSERVATION TIME, WHICH THIS FILE USED TO THROW AWAY.
 *
 * `VenueBookSnapshot.observedAt` — *"When THIS PROCESS finished reading it. Our
 * clock, not theirs."* — is the one truthful age this path has, and
 * `markSourceFromVenuePublicBook` read `snap.bids` / `snap.asks` and discarded
 * it. Every venue quote was therefore stamped with the CALLER's clock and had
 * age exactly zero, which is the condition `mark-policy.ts` names in its own
 * header as defeating every staleness check it defines. `maxAgeSeconds: 300`
 * and `liquidationMaxAgeSeconds: 60` were unreachable on this path in
 * production: no production caller supplies `markSourceFromBook`'s `now`.
 *
 * It matters most on THIS path and not on the matching-depth one for the reason
 * the header above already gives about size: this book belongs to somebody
 * else. An adapter that serves a tracker-maintained book, a retried snapshot, a
 * cached response or a venue that answered slowly all produce a book genuinely
 * older than the moment we asked for it — and only `observedAt` knows by how
 * much.
 *
 * NULL RATHER THAN A SUBSTITUTE. The contract makes the field required, so a
 * missing or unparseable one is a broken adapter, and the safe reading of a
 * broken adapter is "no mark" — substituting our clock is precisely the bug
 * being removed, re-entered through the error path.
 *
 * EXPORTED because `mm/mid-source.ts` had the identical discard on the identical
 * snapshot and now reads the stamp through this function rather than growing a
 * second one. "A snapshot that cannot say when it was read" must mean the same
 * thing on every path that reads a venue book, or the third path drifts from the
 * two that were fixed.
 */
export function readObservedAt(snapshot: { observedAt?: unknown }): Date | null {
  const at = snapshot.observedAt;
  if (!(at instanceof Date)) return null;
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * MarkSource that mids an external venue public book via MarketDataAdapter.
 * Inject the adapter — a real fabric `MarketDataAdapter` or a test double.
 * `createVenueMarketDataAdapter` (re-exported from `@intafaced/venue-adapter`) is
 * how ops names it.
 * This function knows nothing about which venue it is reading,
 * which is why the size-aware gate below applies to every venue for free and no
 * adapter can be given a threshold of its own.
 */
export function markSourceFromVenuePublicBook(input: {
  adapter: Pick<MarketDataAdapter, 'snapshotBook'>;
  /** marketId → unified venue symbol (e.g. BTC/USDT). Missing → null mark. */
  resolveSymbol: VenueSymbolResolver;
  policy?: MarkPolicy;
  /** Snapshot depth — top of book only needs a few levels. Default 5. */
  depthLimit?: number;
  /**
   * Both depth thresholds — the absolute floor at a best level, and the fraction
   * of the priced position that must rest behind it. Omitted → D26-P0-14 sealed
   * pair in `mark-from-depth.ts` (`'100'` quote + 100 bps). Not an open ruling.
   */
  depthPolicy?: DepthQuotePolicy;
}): QuotedMarkSource {
  const limit = input.depthLimit ?? 5;
  const depthPolicy = input.depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY;
  return markSourceFromBook({
    provenance: 'venue',
    policy: input.policy,
    async readBook(marketId, authorisesSize) {
      const symbol = input.resolveSymbol(marketId);
      if (symbol == null || symbol.trim() === '') return null;
      try {
        const snap = await input.adapter.snapshotBook(symbol, limit);
        const observedAt = readObservedAt(snap);
        // A snapshot that cannot say when it was read cannot be aged, and a
        // mark that cannot be aged clears every staleness gate by construction.
        // `VenueBookSnapshot.observedAt` is not optional in the contract, so
        // this branch is an adapter that broke it — refuse, never invent.
        if (observedAt == null) return null;
        const { bestBid, bestAsk } = bestFromVenueBook(snap, depthRequirement(authorisesSize, depthPolicy));
        return { bestBid, bestAsk, last: null, observedAt };
      } catch {
        // Venue down / rate limited / malformed — null, never invent a mid.
        return null;
      }
    },
  });
}

/**
 * Mark from a *maintained* sequenced book (`MaintainedBook` / `book-feed.ts`).
 *
 * Polling `snapshotBook` on every liquidation tick is the contract violation
 * this file's header records. The fabric already joins stream-first + snapshot.
 * A desynced or unservable feed returns null — matching depth remains the
 * fallback. Never invents a mid from a withheld book.
 */
export interface MaintainedVenueBookPort {
  readonly servable: boolean;
  top(): BookTop | null;
  observedAt(): Date | null;
}

export function markSourceFromMaintainedVenueBook(input: {
  resolveSymbol: VenueSymbolResolver;
  bookForSymbol: (symbol: string) => MaintainedVenueBookPort | null;
  policy?: MarkPolicy;
  depthPolicy?: DepthQuotePolicy;
}): QuotedMarkSource {
  const depthPolicy = input.depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY;
  return markSourceFromBook({
    provenance: 'venue',
    policy: input.policy,
    async readBook(marketId, authorisesSize) {
      const symbol = input.resolveSymbol(marketId);
      if (symbol == null || symbol.trim() === '') return null;
      const book = input.bookForSymbol(symbol);
      if (book == null || !book.servable) return null;
      const observedAt = book.observedAt();
      if (observedAt == null) return null;
      const top = book.top();
      if (top == null) return null;
      const snap: VenueTopOfBook = {
        bids: top.bestBid != null && top.bestBidQty != null ? [[top.bestBid, top.bestBidQty]] : [],
        asks: top.bestAsk != null && top.bestAskQty != null ? [[top.bestAsk, top.bestAskQty]] : [],
      };
      const { bestBid, bestAsk } = bestFromVenueBook(snap, depthRequirement(authorisesSize, depthPolicy));
      return { bestBid, bestAsk, last: null, observedAt };
    },
  });
}

/**
 * Prefer primary (venue fabric) when it has a mark; else secondary (matching depth).
 * Either may return null — still never invents.
 *
 * Preference runs at the QUOTE level too, so the winning source's quality and
 * observation time survive the fallback. Collapsing to a bare price string here
 * would hand the liquidation gate an unlabelled mark, and an unlabelled mark is
 * one the gate has no grounds to refuse.
 *
 * THE WHOLE REQUEST IS FORWARDED, `authorisesSize` included. Typing this
 * parameter as anything narrower than `MarkRequest` would silently drop the
 * stake on the way to the source that actually checks it — the fallback path
 * quietly running a weaker gate than the primary, which is how a size-blind
 * reading gets back in after being closed twice. It matters more here than
 * anywhere else that forwards it: the two sources answer the same request
 * DIFFERENTLY, so a dropped stake would not fail, it would silently prefer the
 * venue's unsized answer over the matching book's sized one.
 *
 * ── NON-NULL IS NOT THE SAME AS USABLE, AND THIS IS WHERE THAT BIT
 *
 * `quote()` used to fall through on `null` ALONE. That was indistinguishable
 * from correct while the only way a source could refuse was by returning null —
 * every gate-level refusal happened downstream, and `markPrice()` (which runs
 * the liquidation gate inside `markSourceFromBook`) fell through properly.
 *
 * Carrying `observedAt` created the first refusal that does NOT look like null:
 * a stale venue book is a perfectly well-formed quote that no gate will accept.
 * Under the old rule it WON the preference and then got refused downstream, so a
 * four-hour-old external book would shadow a healthy matching book and the
 * position would be skipped rather than priced — turning "the venue is stale"
 * into "this position cannot be liquidated at all". That is the failure mode
 * this file's own header denies: *"a refusal is not even an outage —
 * `markSourcePrefer` falls through to matching depth."* It had to stay true.
 *
 * So the primary wins only if its quote is usable for ANYTHING —
 * `acceptableForMarking`, the WEAKER of the two gates, deliberately. This
 * function does not know whether its caller is drawing a screen or seizing
 * collateral, so it must not apply the caller's bar; a quote that clears marking
 * but not liquidation is still a legitimate valuation mark and is still
 * preferred, and the consumer's own gate is what refuses it for a seizure.
 *
 * When BOTH are unusable the primary's quote is handed back rather than null, so
 * the caller's gate produces a stated reason ("mark is 14400s old") instead of a
 * bare "no mark". A refusal that says why is worth more than one that does not.
 */
export function markSourcePrefer(primary: MarkSource, secondary: MarkSource, policy: MarkPolicy = DEFAULT_FUTURES_MARK_POLICY): MarkSource {
  const quote =
    primary.quote || secondary.quote
      ? async (args: MarkRequest) => {
          const first = primary.quote ? await primary.quote(args) : null;
          if (first != null && acceptableForMarking(first, args.at, policy).ok) return first;
          const second = secondary.quote ? await secondary.quote(args) : null;
          return second ?? first;
        }
      : undefined;

  return {
    async markPrice(args) {
      const first = await primary.markPrice(args);
      if (first != null) return first;
      return secondary.markPrice(args);
    },
    ...(quote ? { quote } : {}),
  };
}

/**
 * Parse `marketId:BTC/USDT,other:ETH/USDT`.
 * Empty / whitespace → empty map (no invent of symbols).
 * Malformed pairs (no colon, empty either side) are skipped.
 */
export function parseVenueMarkSymbols(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (raw == null || raw.trim() === '') return out;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const marketId = trimmed.slice(0, colon).trim();
    const symbol = trimmed.slice(colon + 1).trim();
    if (!marketId || !symbol) continue;
    out.set(marketId, symbol);
  }
  return out;
}

/** Re-export — single source of truth for venue ids lives in `@intafaced/venue-adapter`. */
export type { VenueMarketDataOptions };
export const createVenueMarketDataAdapter = createVenueMarketDataAdapterFromFabric;

/**
 * Build a venue mark source from ops config, or null when not configured / unknown venue.
 * Symbol map empty is allowed — every market then resolves to null until mapped.
 */
export function createConfiguredVenueMarkSource(input: {
  venueId: string;
  /** Raw `marketId:SYMBOL,...` or pre-parsed map. */
  symbols: string | Map<string, string>;
  policy?: MarkPolicy;
  /** Injectable for tests (skip real HTTP). Requires a non-empty venueId. */
  adapter?: Pick<MarketDataAdapter, 'snapshotBook'> | null;
  /**
   * Both depth thresholds — absolute floor and fraction-of-position. Omitted →
   * the defaults.
   *
   * Present so that the day the owner rules differently for external venues than
   * for our own book, the answer lands here and no call site moves. Today they
   * are deliberately the same numbers on both paths — see the notes on
   * `DEFAULT_MIN_BEST_LEVEL_NOTIONAL` and
   * `DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL`.
   */
  depthPolicy?: DepthQuotePolicy;
  /**
   * When set, marks come from the sequenced MaintainedBook (stream-first).
   * Default unset keeps the snapshot poll (legacy, gated by staleness).
   */
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
}): { source: QuotedMarkSource; venueId: string; symbolCount: number } | null {
  const venueId = input.venueId.trim().toLowerCase();
  // Feature off — empty / off / none never invents a mark port.
  if (!venueId || venueId === 'off' || venueId === 'none' || venueId === 'false') return null;

  const map = typeof input.symbols === 'string' ? parseVenueMarkSymbols(input.symbols) : input.symbols;
  const adapter = input.adapter === undefined ? createVenueMarketDataAdapter(venueId) : input.adapter;
  if (!adapter) return null;

  const resolveSymbol = (marketId: string) => map.get(marketId) ?? null;
  const source = input.bookForSymbol
    ? markSourceFromMaintainedVenueBook({
        resolveSymbol,
        bookForSymbol: input.bookForSymbol,
        policy: input.policy,
        ...(input.depthPolicy ? { depthPolicy: input.depthPolicy } : {}),
      })
    : markSourceFromVenuePublicBook({
        adapter,
        resolveSymbol,
        policy: input.policy,
        ...(input.depthPolicy ? { depthPolicy: input.depthPolicy } : {}),
      });

  return {
    venueId,
    symbolCount: map.size,
    source,
  };
}
