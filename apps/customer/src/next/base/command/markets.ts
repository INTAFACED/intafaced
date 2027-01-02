/** Markets by the names people say, on top of the name the plug gives. The key is the market's `base`. */
import type { Market, MarketId } from '../../plug';
import { NAMED, NAMES } from '../market-names';
import { type Names, namesOf } from './match';
import { plain } from './plain';

const SAID: Readonly<Record<string, string>> = Object.fromEntries(
  `BTC xbt|ETH ether|XRP ripple|TON telegram|HYPE hl|POL matic|GOOGL google|META facebook|MSTR microstrategy|TSM taiwan semi|HOOD robin hood|SKHX hynix|SKHY hynix|SMSN samsung electronics|BABA ali baba|LLY lilly|KR200 korea,kospi,kospi 200|EWY korea,kospi|JP225 nikkei,japan|EWJ nikkei|SP500 spx,s&p,es,spy|US500 spx,s&p,sp500,es,spy|USA500 spx,s&p,sp500,es,spy|USTECH nasdaq,nasdaq 100,ndx,nq,qqq|XYZ100 nasdaq,nasdaq 100,ndx,nq,qqq|SMALL2000 russell,russell 2000,iwm|NIFTY india,nifty 50|VIX fear,vol|GOLD xau,xauusd|SILVER xag,xagusd|PAXG gold|XAUT gold|COPPER hg|CL wti,crude,oil|USOIL wti,crude,oil|OIL crude|BRENTOIL brent,crude,oil|NATGAS gas,natural gas|EUR eurusd,euro dollar|GBP gbpusd,cable,sterling,pound|JPY usdjpy,yen|KRW won|DXY dollar,dollar index|kPEPE pepe|kBONK bonk|kSHIB shib,shiba|kFLOKI floki|SOXL semis,chips|SPACEX space x|SPCX space x`
    .split('|')
    .map((x) => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]),
);
const GROUP = {
  crypto: 'crypto coin',
  stock: 'stock share equity',
  index: 'index',
  metal: 'metal commodity',
  commodity: 'commodity energy',
  currency: 'currency fx forex',
} as const;
/** Companies and coins whose whole name is a word of every day: "my strategy" is no order in MSTR. They are found by their short name, and by their other names. */
const A_WORD = new Set(
  'strategy circle volatility perplexity cognition coherent compound curve dash gas immutable injective lighter maker mantle optimism plasma sky sonic stacks stellar story zoom'.split(
    ' ',
  ),
);
/** What the screen calls it where its own list has no name: whoever reads "Tesla" there types "tesla". */
function shownAs(m: Market): string[] {
  const coin = m.id.replace(/-(PERP|USDC)$/, ''),
    name = NAMED[coin] ?? (m.name ? undefined : (NAMED[m.base] ?? NAMES[m.base]));
  return name && !A_WORD.has(name.toLowerCase()) && plain(name) !== plain(m.base) ? [name] : [];
}
const saidOf = (m: Market): string[] => [...new Set([...(SAID[m.base]?.split(',') ?? []), ...shownAs(m)].map((n) => plain(n)))];

export interface Shelf {
  list: readonly { market: Market; names: Names }[];
  by: ReadonlyMap<MarketId, Market>;
  said: ReadonlyMap<string, readonly Market[]>;
  own: ReadonlySet<string>;
  /** Every market by each way to write it. */ calls: ReadonlyMap<string, readonly Market[]>;
}
const cache = new WeakMap<readonly Market[], Shelf>();
/** Made once for each list of markets. */
export function shelf(all: readonly Market[]): Shelf {
  let s = cache.get(all);
  if (!s) {
    const said = new Map<string, Market[]>(),
      calls = new Map<string, Market[]>();
    for (const m of all) {
      for (const n of saidOf(m)) {
        const k = plain(n).replaceAll(' ', '');
        said.set(k, [...(said.get(k) ?? []), m]);
      }
      for (const n of new Set(callsOf(m))) calls.set(n, [...(calls.get(n) ?? []), m]);
    }
    cache.set(
      all,
      (s = {
        list: all.map((market) => ({
          market,
          names: namesOf(
            [market.base, market.name, market.id, `${market.base}${market.quote}`, ...saidOf(market)],
            `${market.kind === 'spot' ? 'spot coin' : 'perp futures'} ${GROUP[market.group]}`,
          ),
        })),
        by: new Map(all.map((m) => [m.id, m])),
        said,
        calls,
        own: new Set(calls.keys()),
      }),
    );
  }
  return s;
}
/** Every way to write one market that can't mean a slip of the finger. */
export const callsOf = (m: Market): readonly string[] =>
  [m.base, m.id, m.id.replace(/-(PERP|USDC)$/, ''), m.name ?? m.base, `${m.base}/${m.quote}`].map((x) => plain(x).replaceAll(' ', ''));
const labels = new WeakMap<ReadonlyMap<MarketId, Market>, Map<MarketId, string>>();
/** "BTC", "BTC coin" for the spot market beside a future, "HYPE coin for USDT" where it also trades for USDC, "TSLA on xyz" where two places trade it. */
export function label(m: Market, by: ReadonlyMap<MarketId, Market>): string {
  let known = labels.get(by);
  if (!known) labels.set(by, (known = new Map()));
  let l = known.get(m.id);
  if (l === undefined) known.set(m.id, (l = labelOf(m, by)));
  return l;
}
function labelOf(m: Market, by: ReadonlyMap<MarketId, Market>): string {
  const place = m.id.includes(':') ? m.id.split(':')[0] : null;
  if (m.kind === 'perp' && !place) return m.base;
  const same = [...by.values()].filter((o) => o.id !== m.id && o.base === m.base);
  if (!same.length) return m.base;
  if (m.kind === 'perp') return `${m.base} on ${place}`;
  const twice = same.some((o) => o.kind === 'spot');
  return `${m.base} coin${twice && m.quote !== 'USDC' ? ` for ${m.quote}` : ''}`;
}
