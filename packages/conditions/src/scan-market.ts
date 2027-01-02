/** What the exchange's public answers say of a market, as a scan reads it. The desk builds more on its own quotes; the group of a market is told here for both. */
import type { ScanGroup } from '@intafaced/contracts/scan-rules';
import type { VenueMarketState, VenueTickersRead } from '@intafaced/contracts/trade-venue-door';
import type { ScanMarket, ScanQuote } from './scan.js';

const GROUPS = { stocks: 'stock', indices: 'index', commodities: 'commodity', currencies: 'currency' } as const;
/** The venue counts metals among the commodities. */
const METALS = /^(?:[a-z]+:)?(?:GOLD|SILVER|COPPER|PLATINUM|PALLADIUM|ALUMINIUM|XAU|XAG)$/i;

/**
 * What xyz lists that is no share. Everything it lists is from outside crypto, so a market of its own without published hours, or after the last day
 * of a calendar, is one of these or a share, and never a coin.
 */
const OTHERS: readonly (readonly [ScanGroup, RegExp])[] = [
  ['index', /^xyz:(?:SP500|XYZ100|SMALL2000|JP225|KR200|NIFTY|VIX)$/],
  ['currency', /^xyz:(?:EUR|GBP|JPY|KRW|DXY)$/],
  ['commodity', /^xyz:(?:CL|BRENTOIL|NATGAS|HO|CORN|WHEAT)$/],
  ['metal', /^xyz:(?:GOLD|SILVER|COPPER|PLATINUM|PALLADIUM|ALUMINIUM)$/],
];

/** A market somebody else runs at the same exchange carries their name in front: `abc:GOLD` is gold. */
export const baseOf = (state: Pick<VenueMarketState, 'baseAsset'>): string => state.baseAsset.replace(/^[a-z0-9]+:/, '');
export function groupOf(state: Pick<VenueMarketState, 'baseAsset' | 'session' | 'assetClass'>): ScanGroup {
  const covers = state.session.known ? state.session.value.schedule?.covers : undefined;
  if (covers) return covers === 'commodities' && METALS.test(state.baseAsset) ? 'metal' : GROUPS[covers];
  if (state.baseAsset.startsWith('xyz:')) return OTHERS.find(([, names]) => names.test(state.baseAsset))?.[0] ?? 'stock';
  return state.assetClass === 'equity' ? 'stock' : 'crypto';
}

export type TickerRow = VenueTickersRead['value'][string];
/** For whoever reads the public answers alone. Null: its price isn't of now, so nothing of it is known. */
export function scanMarketOf(state: VenueMarketState, row: TickerRow | undefined, now: number): { m: ScanMarket; q: ScanQuote } | null {
  if (!row?.mark || row.pricesOf !== undefined || state.pricesOf !== undefined) return null;
  const { funding } = state,
    open = Number(row.open ?? NaN);
  return {
    m: {
      id: state.symbol,
      base: baseOf(state),
      kind: state.kind === 'perpetual' ? 'perp' : 'spot',
      group: groupOf(state),
      open: state.status === 'trading' && state.listing.open && !state.listing.delisted,
    },
    q: {
      mark: row.mark,
      change24h: open > 0 ? String(Number(row.mark) / open - 1) : (row.changePct ?? null),
      high24h: row.high ?? null,
      low24h: row.low ?? null,
      volume24h: row.quoteVolume ?? null,
      openInterest: state.openInterest ?? null,
      // Funding that was due a minute ago is no funding of now.
      funding:
        funding && Date.parse(funding.nextFundingAt) > now - 60_000
          ? { rate: funding.rate, everyHours: funding.intervalSeconds / 3_600 }
          : null,
    },
  };
}
