/** From many markets to the things people know: bitcoin once, and not five times. And finding them the way people say them. */
import { compare, dec, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { Market, MarketId, Quote } from '../../plug';
import type { Asset, Found } from '../../plug/markets';
import { GROUPS, NAMED, NAMES } from './words';

/** What only a question needs: the words people say for a thing, and what it is. Its file comes after the page. */
export type Words = typeof import('./said');

type Quotes = Readonly<Record<MarketId, Quote>>;
type Group = readonly [Market, ...Market[]];

/** "xyz:STX" of "xyz:STX-PERP". */
const coinOf = (m: Market): string => m.id.replace(/-(PERP|[A-Z0-9]+)$/, '');
const nameOf = (m: Market): string | null => NAMED[coinOf(m)] ?? NAMED[m.base] ?? m.name ?? NAMES[m.base] ?? null;
const volumeOf = (quotes: Quotes, id: MarketId): Scaled => dec(quotes[id]?.volume24h) ?? -1n;
const TWENTY = 20n;
/** Two markets of one thing cost the same, to a twentieth. Two things that share a ticker, a share and a coin, never do. */
function near(a: Quote | undefined, b: Quote | undefined): boolean {
  const [x, y] = [dec(a?.mark), dec(b?.mark)];
  if (x === null || y === null) return false;
  const apart = sub(x, y);
  return (apart < ZERO ? -apart : apart) * TWENTY <= x;
}
/** The ticker most of its markets use; of two, the one that trades most. */
const symbolOf = (g: Group): string => (g.find((m) => !m.id.includes(':') && m.kind === 'perp') ?? g[0]).base;

/** The most traded first. `before` keeps the market that spoke for an asset, unless another trades twice as much: a price that changes its source jumps. */
export function assetsOf(
  markets: readonly Market[],
  quotes: Quotes,
  before: ReadonlyMap<string, MarketId>,
  pending: Set<MarketId>,
): Asset[] {
  const volumes = new Map(markets.map((m) => [m.id, volumeOf(quotes, m.id)]));
  const volume = (m: Market): Scaled => volumes.get(m.id) ?? -1n;
  const groups: [Market, ...Market[]][] = [];
  const by = new Map<string, (typeof groups)[number][]>();
  for (const m of [...markets].sort((a, b) => compare(volume(b), volume(a)))) {
    const name = nameOf(m);
    const keys = [`t:${m.base}`, ...(name ? [`n:${name}`] : [])];
    const home = keys.flatMap((k) => by.get(k) ?? []).find((g) => near(quotes[g[0].id], quotes[m.id]));
    const g = home ?? [m];
    if (home) home.push(m);
    else groups.push(g);
    for (const k of keys) {
      const list = by.get(k) ?? [];
      if (!list.includes(g)) by.set(k, [...list, g]);
    }
  }
  // Without both prices near() cannot yet decide whether namesakes belong together.
  for (const namesakes of by.values()) {
    if (namesakes.length > 1) for (const [m] of namesakes) if (!quotes[m.id]) pending.add(m.id);
  }
  // The exchange's own markets get the short address first: STX is the coin, and the share is "xyz:STX".
  const own = (g: Group) => (g.some((m) => !m.id.includes(':')) ? 0 : 1);
  const ids = new Map<string, Group>();
  const idOf = new Map<Group, string>();
  for (const g of [...groups].sort((a, b) => own(a) - own(b))) {
    const id = [symbolOf(g), coinOf(g[0]), g[0].id].find((one) => !ids.has(one)) ?? g[0].id;
    ids.set(id, g);
    idOf.set(g, id);
  }
  return groups.map((g): Asset => {
    const id = idOf.get(g) ?? g[0].id;
    const was = g.find((m) => m.id === before.get(id));
    const main = was && volume(g[0]) < 2n * volume(was) ? was : g[0];
    // an exchange that doesn't say what it lists calls everything crypto
    const kind = g.find((m) => m.group !== 'crypto') ?? main;
    const symbol = symbolOf(g);
    const futures = [main, ...g].filter((m) => m.kind === 'perp');
    const spot = g.find((m) => m.kind === 'spot' && m.open && m.quote === 'USDC') ?? g.find((m) => m.kind === 'spot' && m.open);
    return {
      id,
      symbol,
      name: nameOf(main) ?? g.map(nameOf).find((one) => one !== null) ?? null,
      group: kind.group,
      main: main.id,
      markets: [main.id, ...g.filter((m) => m !== main).map((m) => m.id)],
      own: spot?.id ?? null,
      future: (futures.find((m) => m.open) ?? futures[0])?.id ?? null,
      about: null,
    };
  });
}

// ---------------------------------------------------------------- finding them

const plain = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim();
/** Words that say nothing about which one is meant. */
const FILL = new Set(
  'a an the of in on for buy sell long short trade price chart coin token stock share company usd usdc usdt perp futures'.split(' '),
);

/** Each with what it is, in words. */
export const withWords = (assets: readonly Asset[], { aboutOf }: Words): Asset[] =>
  assets.map((one) => ({ ...one, about: aboutOf(one.symbol, one.group) }));

/** One letter wrong, missing, too many or swapped. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
interface Hit {
  score: number;
  why: string | null;
}
/** Below this only a slip of the finger fits. */
const SURE = 20;
function hit(a: Asset, word: string, name: string, words: readonly string[], more: Words | null): Hit | null {
  const symbol = a.symbol.toLowerCase();
  const yes = (score: number, why: string | null = null): Hit => ({ score, why });
  if (symbol === word || name === word) return yes(100);
  if (more?.ALSO[word] === a.symbol) return yes(95);
  if (words.includes(word)) return yes(90);
  if (word.length >= 2 && (symbol.startsWith(word) || words.some((w) => w.startsWith(word)))) return yes(80);
  if (GROUPS[word] === a.group) return yes(70);
  const said = more?.SAID.get(a.symbol)?.find((s) => s.word === word || (word.length >= 3 && s.word.startsWith(word)));
  if (said) return yes(60, said.why);
  if (word.length >= 3 && (symbol.includes(word) || name.includes(word))) return yes(40);
  return words.some((w) => close(word, w)) ? yes(SURE) : null;
}

/** `assets` come with the most traded first, and among equals that order stays. Nothing typed finds nothing. Without `more` a thing is found by its name and its ticker alone. */
export function find(assets: readonly Asset[], text: string, most: number, more: Words | null): Found[] {
  const whole = plain(text);
  if (!whole) return [];
  const all = whole.split(' ');
  const wanted = all.filter((w) => !FILL.has(w));
  const words = wanted.length > 0 ? wanted : all;
  const phrase = words.join(' ');
  const out: (Found & { score: number })[] = [];
  for (const asset of assets) {
    // "sk hynix" as one, or every word by itself
    const name = plain(asset.name ?? '');
    const parts = name.split(' ');
    const one = hit(asset, phrase, name, parts, more);
    if (!one && words.length === 1) continue;
    const hits = one ? [one] : [];
    if (!one) {
      for (const word of words) {
        const part = hit(asset, word, name, parts, more);
        if (!part) break;
        hits.push(part);
      }
    }
    if (hits.length < (one ? 1 : words.length)) continue;
    const named = hits.some((h) => h.why === null && h.score >= 80);
    out.push({ asset, score: Math.min(...hits.map((h) => h.score)), why: named ? null : (hits.find((h) => h.why)?.why ?? null) });
  }
  // a slip of the finger counts only when nothing was meant literally
  const sure = out.filter((x) => x.score > SURE);
  return (sure.length > 0 ? sure : out)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ asset, why }) => ({ asset, why }));
}
