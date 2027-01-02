/** The markets of this moment for the way around: four on its welcome, and all of its last picture. They are written as the app itself writes them. */
import { phoneAround, type Shown, type Today, type Told } from '../../base/phone-around.ts';
import { dayOf } from '../../base/day.ts';
import { cmp } from '../../base/dec.ts';
import { short } from '../../base/format.ts';
import type { Dec, Market, Plug, Quote } from '../../plug.ts';
import type { Asset, Board, Moved, Paths } from '../../plug/markets.ts';
import { logo } from '../app/logos.ts';
import { pct, priced } from '../columns/figure.ts';
import { known } from '../columns/trail.ts';
import { apart } from '../phone/place.ts';
import { dayMove, furthest, oddOf, saysOf, unusualFirst } from '../phone/unusual.ts';

const FOUR = ['BTC', 'TSLA', 'GOLD', 'CL'];
/** No oftener than an eye reads them. */
const REST_MS = 1_000,
  /** The lists keep their order that long, as in Markets. */ ORDER_MS = 15_000;
/** So many lines fill the tallest phone. */
const LINES = 9,
  /** And so many stand there whole on the shortest. */ LEAD = 3,
  /** Among so many of the most traded a name is one that people know. */ KNOWN = 50;

/** What has to be read for it. */
export interface Read {
  readonly assets: readonly Asset[];
  readonly markets: readonly Market[];
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly ways: Paths;
  readonly board: Board | null;
  readonly moved: Moved | null;
  /** "on xyz", where a name stands twice. */ readonly place: (a: Asset) => string;
}
const KINDS: Readonly<Record<Market['group'], string>> = {
  crypto: 'a coin',
  stock: 'a share',
  index: 'an index',
  metal: 'a metal',
  commodity: 'a commodity',
  currency: 'a currency',
};
/** Where nobody knows its name the short one stands there twice: "BIGTIME", and never "Gold" beside "GOLD". */
const named = (a: Asset): boolean => !!a.name && a.name !== a.symbol;
/** It moved, and further than on a usual day: only then it can be told of. */
const tells = (is: Read, a: Asset): boolean =>
  /[1-9]/.test(pct(dayMove(is.quotes, a) ?? null)) && !!is.quotes[a.main]?.mark && Number(is.board?.rows[a.id]?.times ?? 0) >= 1.1;
const fromNewYork = (is: Read, a: Asset): boolean => dayOf(is.quotes[a.main]).closed !== null;
const isKnown = (is: Read, a: Asset): boolean => {
  const traded = (b: Asset): Dec => is.board?.rows[b.id]?.volume ?? '0';
  return named(a) && is.assets.filter((b) => cmp(traded(b), traded(a)) > 0).length < KNOWN;
};
/** Of those that lead the list the first whose name people know, by how much it is traded and never by a list of ours. If there is none, the first. */
export function starOf(is: Read, odd: readonly Asset[]): Asset | null {
  const lead = odd.slice(0, LEAD).filter((a) => tells(is, a));
  return lead.find((a) => isKnown(is, a)) ?? lead[0] ?? null;
}
/** What is true of it now, in two short sentences. Whoever may not know it reads what it is. */
export function saysTrue(is: Read, a: Asset): string {
  const move = pct(dayMove(is.quotes, a) ?? null, 2, false),
    whom = named(a) && a.name!.length <= 24 ? a.name! : a.symbol,
    who = isKnown(is, a) ? whom : `${whom}, ${KINDS[a.group]},`,
    down = /^[-−]/.test(move),
    since = fromNewYork(is, a) ? ' since New York closed' : '';
  return `${who} is ${down ? 'down' : 'up'} ${move.replace(/^[-−+]/, '')}${since}. That’s ${Number(is.board!.rows[a.id]!.times).toFixed(1)} times its usual day.`;
}
/** `tile`: there is no room for two decimals and the word that it counts from New York's close. */
function shown(is: Read, a: Asset, by: 'busy' | 'odd', tile = false): Shown {
  const q = is.quotes[a.main],
    move = dayMove(is.quotes, a) ?? null,
    place = is.place(a),
    ny = fromNewYork(is, a),
    vs = (is.ways[a.id] ?? []).map((p) => p.v),
    [lo, hi] = [Math.min(...vs), Math.max(...vs)],
    every = Math.max(1, Math.floor(vs.length / 34));
  return {
    id: a.id,
    name: a.name ?? a.symbol,
    sub: [`${a.symbol}${place ? ` ${place}` : ''}`, saysOf(is.board?.rows[a.id], by === 'busy', a.symbol.length + place.length)],
    price: priced(is.markets.find((one) => one.id === a.main) ?? null, q?.mark),
    move: pct(move, tile && ny ? 1 : 2),
    up: !move?.startsWith('-'),
    ny,
    way:
      vs.length > 8 && hi > lo
        ? vs.filter((_, i) => i % every === 0 || i === vs.length - 1).map((v) => Math.round((1.5 + ((hi - v) / (hi - lo)) * 13) * 10) / 10)
        : null,
    face: [logo(a.symbol, a.group === 'stock'), a.symbol.slice(0, 2)],
  };
}
export interface Order {
  readonly odd: readonly Asset[];
  readonly tiles: readonly Asset[];
  readonly star: Asset | null;
}
/** `was`: the star so far. It stays one as long as it is among the first, so nobody loses what they are reading about. */
export function orderOf(is: Read, was: string | undefined): Order {
  const odd = unusualFirst(is.assets, is.board),
    still = odd.slice(0, LEAD).find((a) => a.id === was && tells(is, a)),
    three = furthest(is.assets, is.board, (a) => dayMove(is.quotes, a));
  return { odd, tiles: three.flatMap((id) => is.assets.find((a) => a.id === id) ?? []), star: still ?? starOf(is, odd) };
}
/** Null as long as a part of it isn't known, or on a day when nothing is unusual: then there is no such picture. */
export function todayOf(is: Read, { odd, tiles, star }: Order): Today | null {
  if (!star || !tells(is, star) || !is.moved || odd.length < LEAD || tiles.length < 3) return null;
  const many = oddOf(is.board);
  return {
    rose: is.moved.rose,
    fell: is.moved.fell,
    under: [...(is.moved.traded ? [`$${short(is.moved.traded)} traded`] : []), ...(many ? [`${many} move twice as far as usual`] : [])],
    tiles: tiles.map((a) => shown(is, a, 'odd', true)),
    busy: is.assets.slice(0, LINES).map((a) => shown(is, a, 'busy')),
    odd: odd.slice(0, LINES).map((a) => shown(is, a, 'odd')),
    star: star.id,
    says: saysTrue(is, star),
  };
}

/** Until they leave, or until what this returns is called. */
export function tellPrices(plug: Plug): () => void {
  const daily = plug.daily,
    paths = daily?.paths?.('1D'),
    moved = daily?.moved(),
    read = (): Read => ({
      assets: known(daily?.assets.read() ?? { is: 'loading' }) ?? [],
      markets: known(plug.markets.read()) ?? [],
      quotes: known(plug.quotes.read()) ?? {},
      ways: known(paths?.read() ?? { is: 'loading' }) ?? {},
      board: known(daily?.board?.read() ?? { is: 'loading' }),
      moved: known(moved?.read() ?? { is: 'loading' }),
      place: (a) => apart(plug, a),
    });
  let soon: ReturnType<typeof setTimeout> | undefined,
    said = '',
    order: Order | null = null,
    since = -1;
  const tell = (): void => {
    soon = undefined;
    const is = read(),
      now = Math.floor(Date.now() / ORDER_MS);
    if (!order?.star || now !== since) order = orderOf(is, order?.star?.id);
    since = now;
    const four = FOUR.flatMap((id) => is.assets.find((a) => a.id === id && is.quotes[a.main]?.mark && dayMove(is.quotes, a)) ?? []),
      told: Told = { four: four.map((a) => shown(is, a, 'busy')), today: todayOf(is, order) },
      words = JSON.stringify(told);
    if ((told.four.length || told.today) && words !== said) phoneAround.prices(told);
    said = words;
  };
  const later = (): void => void (soon ??= setTimeout(tell, said ? REST_MS : 0));
  const offs = [plug.quotes, daily?.assets, daily?.board, paths, moved].map((one) => one?.watch(later));
  // The guide may have come only now: whatever page it says it is on, it hears them once more.
  offs.push(
    phoneAround.watch(() => {
      said = '';
      later();
    }),
  );
  later();
  return () => {
    clearTimeout(soon);
    for (const off of offs) off?.();
  };
}
