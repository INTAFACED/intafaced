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

let made: ReadonlyMap<MarketId, string> | undefined;
/** Their name for each of our markets that was seen on their pages. The table says which, and nothing else has one. */
const table = (): ReadonlyMap<MarketId, string> =>
  (made ??= new Map([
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
  const symbol = table().get(market);
  return symbol
    ? `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}${candle ? `&interval=${candleThere(candle)}` : ''}`
    : null;
}

const SAID = /^(?:(?:open|show|see|view)(?: me)? )?(.{1,40} )?trading ?v(?:i(?:ew?)?)?(?: charts?)?(?: (?:of|for) (.{1,40}))?$/,
  FILLS = new Set(['in', 'on', 'at', 'the', 'this', 'my', 'chart', 'it']),
  NONE: readonly Market[] = [];
/**
 * In Search: "tradingview" is the market in front, or the one everybody begins with, and "eth in tradingview" that one. It stands there only for
 * who types their name. As a place among the others half of its letters found it too, and Enter on "open" would have left the app.
 * `candle` is asked at the press, so it is the candle size on the chart then.
 */
export function tradingViewSaid(
  plug: Plug,
  here: MarketId | null,
  text: string,
  candle: () => string | null | undefined = () => null,
): Place | null {
  const said = SAID.exec(plain(text));
  if (!said) return null;
  const all = plug.markets.read(),
    markets = 'value' in all ? all.value : NONE,
    word = `${said[1] ?? ''} ${said[2] ?? ''}`
      .split(' ')
      .filter((w) => w && !FILLS.has(w))
      .join(''),
    { calls, said: names } = shelf(markets),
    hits = word ? (calls.get(word) ?? names.get(word) ?? []) : markets.filter((m) => m.id === (here ?? 'BTC-PERP')),
    m = hits.find((x) => x.id === here) ?? hits.find((x) => x.kind === 'perp' && !x.id.includes(':')) ?? hits[0];
  return m && atTradingView(m.id)
    ? {
        id: 'tradingview',
        title: TRADINGVIEW,
        now: () => m.name ?? m.base,
        kind: 'room',
        go: () => void window.open(atTradingView(m.id, candle())!, '_blank', 'noopener,noreferrer'),
      }
    : null;
}
