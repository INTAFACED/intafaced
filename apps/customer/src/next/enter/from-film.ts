/**
 * Somebody presses something at the end of the film, and sits at the real desk. The film's link brings `place`, what they pressed, and `layout`, the
 * desk they sat at. Both are only looked up here, and nothing else in the address is read: no market, amount or order can come in this way. All of it
 * leaves the address before the page is drawn, so a reload and Back open the page they are on and never the arrival.
 */
import { DESK_PATHS } from '../../app/desk-paths';
import type { Popup, Seat } from '../base/desk-entry';
import type { Visit } from '../base/house';
import { hrefOf, signInAt } from '../places';

/** One press in the film. */
interface Press {
  /** Another room than the desk. */ to?: 'home' | 'markets' | 'me';
  desk?: string;
  /** What stands in front of its tabs there. */ box?: string;
  /** What opens over the desk. */ pops?: Popup;
  /** The search. */ searches?: true;
}
const PLACES: ReadonlyMap<string, Press> = new Map<string, Press>([
  ['home', { to: 'home' }],
  ['markets', { to: 'markets' }],
  ['me', { to: 'me' }],
  ['trading', { desk: 'trading' }],
  // Scrolling on at the film's end brings this one: nobody chose a desk, so it is the one they sat at.
  ['charts', {}],
  ['focus', { desk: 'focus' }],
  ['search', { searches: true }],
  ['account', { pops: 'account' }],
  ['settings', { pops: 'settings' }],
  ['desks', { pops: 'desks' }],
  ['add', { pops: 'add' }],
  ['order', { box: 'ticket' }],
  ['positions', { box: 'positions' }],
  ['orders', { box: 'orders' }],
  ['history', { box: 'history' }],
]);
/** Of the film's three desks this one is ours too. Whoever sat at another one gets the desk that everybody begins on. */
const DESKS: ReadonlyMap<string, string> = new Map([['2', 'flow']]);
/** The film's charts: Bitcoin, two below it, four beside the order. */
const CHARTS: Seat['charts'] = [
  { coin: 'BTC', step: '1m' },
  { coin: 'ETH', step: '15m' },
  { coin: 'SOL', step: '1h' },
  { coin: 'HYPE', step: '15m' },
  { coin: 'ZEC', step: '1h' },
  { coin: 'XRP', step: '5m' },
  { coin: 'GOLD', step: '4h' },
];
/** The film is about Bitcoin. On a phone its page is where they arrive, with Home behind it. */
const COIN: Visit = { room: 'coin', part: 'BTC' };
const DESK: Visit = { room: 'desk' };

export interface FromFilm {
  /** The address for whoever is signed in, where it is another one than for a visitor. */
  readonly signedIn: string | null;
  /** They asked for the search, which takes every letter from then on. */
  readonly searches: boolean;
  readonly seat: Seat;
}

/** Null for everybody who doesn't come from there: for them nothing is read and nothing changes. */
export function takeFromFilm(
  { pathname, search }: Pick<Location, 'pathname' | 'search'>,
  leave: (to: string) => void,
  phone: boolean,
): FromFilm | null {
  const path = pathname.replace(/(.)\/+$/, '$1');
  if (path !== '/' && !DESK_PATHS.has(path)) return null;
  const said = new URLSearchParams(search);
  if (said.get('from') !== 'film') return null;
  const press = PLACES.get(said.get('place') ?? '') ?? {},
    desk = press.desk ?? DESKS.get(said.get('layout') ?? '') ?? null,
    stands = hrefOf(phone ? COIN : DESK);
  let pops = press.pops ?? null;
  const take = (): Popup | null => {
    const it = pops;
    pops = null;
    return it;
  };
  // A visitor has no room of their own yet: "Me" is the door, and it leads back to where they sit, as "Sign in" on the desk does.
  leave(press.to === 'me' ? signInAt({ pathname: stands, search: '', hash: '' }) : press.to ? hrefOf({ room: press.to }) : stands);
  return {
    signedIn: press.to === 'me' ? hrefOf({ room: 'account' }) : null,
    searches: press.searches === true,
    seat: { desk, box: press.box ?? null, charts: desk === 'flow' ? CHARTS : [], take },
  };
}
