/**
 * "Open in TradingView": a plain link from a market here to the same one there, for whoever keeps drawings and scripts in an account of their own.
 * Nothing of theirs is loaded, and the address holds the market and the candle size and nothing about the person.
 *
 * External: the address is the one behind "Full chart" on TradingView's own symbol pages, `/chart/?symbol=HYPERLIQUID%3ABTCUSDC.P` (read 2 Jan 2027).
 * `interval` isn't documented by them for this address: their charts write minutes as a number and days, weeks and months as D, W and M. An address
 * that doesn't take it opens the same market with the candles used there last.
 */
import type { Market, MarketId, Plug } from '../plug.ts';
import { shelf } from './command/markets.ts';
import { plain } from './command/plain.ts';
import type { Place } from './command/rows.ts';
import { EXCHANGES, FUTURES, SPOT } from './tradingview-markets.ts';

export const TRADINGVIEW = 'Open in TradingView';

let table: ReadonlyMap<MarketId, string> | undefined;
/** Their name for each of our markets that was seen on their pages. The table says which, and nothing else has one. */
const names = (): ReadonlyMap<MarketId, string> =>
  (table ??= new Map([
    ...FUTURES.split(' ').map((coin): [MarketId, string] => {
      const at = coin.indexOf(':') + 1;
      return [`${coin}-PERP`, `${EXCHANGES[coin.slice(0, at)]}:${coin.slice(at).toUpperCase()}USDC.P`];
    }),
    ...SPOT.split(' ').map((pair): [MarketId, string] => {
      const [ours, theirs] = pair.split('=') as [string, string];
      return [ours, `${EXCHANGES['']}:${theirs}`];
    }),
  ]));

/** "45m" is 45 there, "4h" 240, "1d" D and "3d" 3D. */
function candleThere(candle: string): string {
  const n = Number(candle.slice(0, -1)),
    unit = candle.slice(-1);
  return unit === 'm' ? `${n}` : unit === 'h' ? `${n * 60}` : `${n === 1 ? '' : n}${unit.toUpperCase()}`;
}
/** Where this market stands there. Null: no sure counterpart, so no link, because a wrong chart is worse than none. */
export function atTradingView(market: MarketId, candle?: string | null): string | null {
  const symbol = names().get(market);
  return symbol
    ? `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}${candle ? `&interval=${candleThere(candle)}` : ''}`
    : null;
}

/** Asked at the press, so it is the candle size on the chart then. */
type Candle = () => string | null | undefined;
function placeOf(id: string, m: Market | undefined, candle: Candle = () => null): Place | null {
  return m && atTradingView(m.id)
    ? {
        id,
        title: TRADINGVIEW,
        called: ['tradingview', 'trading view', 'in tradingview', 'on tradingview', 'tradingview chart', 'chart in tradingview'],
        now: () => m.name ?? m.base,
        kind: 'room',
        go: () => void window.open(atTradingView(m.id, candle())!, '_blank', 'noopener,noreferrer'),
      }
    : null;
}
const NONE: readonly Market[] = [];
function marketsOf(plug: Plug): readonly Market[] {
  const all = plug.markets.read();
  return 'value' in all ? all.value : NONE;
}
/** In Search, for the market in front. Where none is, the one everybody begins with. */
export function placesAtTradingView(plug: Plug, here: MarketId | null, candle?: Candle): readonly Place[] {
  const id = here ?? 'BTC-PERP';
  return [
    placeOf(
      'tradingview',
      marketsOf(plug).find((m) => m.id === id),
      candle,
    ) ?? [],
  ].flat();
}
const SAID = /^(?:(?:open|show|see|view)(?: me)? )?(.{1,40} )?trading ?view(?: charts?)?(?: (?:of|for) (.{1,40}))?$/,
  FILLS = new Set(['in', 'on', 'at', 'the', 'this', 'my', 'chart', 'it']);
/** "eth in tradingview": that market, whichever stands in front. */
export function tradingViewSaid(plug: Plug, here: MarketId | null, text: string, candle?: Candle): Place | null {
  const m = SAID.exec(plain(text)),
    word = m && `${m[1] ?? ''} ${m[2] ?? ''}`.split(' ').filter((w) => w && !FILLS.has(w));
  if (!word?.length) return null;
  const all = shelf(marketsOf(plug)),
    key = word.join(''),
    hits = all.calls.get(key) ?? all.said.get(key) ?? [];
  return placeOf(
    'tradingview-of',
    hits.find((x) => x.id === here) ?? hits.find((x) => x.kind === 'perp' && !x.id.includes(':')) ?? hits[0],
    candle,
  );
}
