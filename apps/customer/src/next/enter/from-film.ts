/**
 * Somebody presses something at the end of the film, and sits at the real desk. The film's link brings `place`, what they pressed, and `layout`, the
 * desk they sat at. Both are only looked up here, and nothing else in the address is read: no market, amount or order can come in this way. All of it
 * leaves the address before the page is drawn, so a reload and Back open the page they are on and never the arrival. The desk they sit at stays the same
 * one: after a reload in this tab, and for whoever has set up none in this browser, as after creating an account.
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
/** Nobody's name is in either. `HERE`, in this tab: the desk they still sit at. `BEGINS`, in this browser: the film's desk, for whoever has none of their own. */
const HERE = 'intafaced.next.film.sits',
  BEGINS = 'intafaced.next.film.desk';
const OURS: ReadonlySet<string> = new Set([...DESKS.values(), ...[...PLACES.values()].flatMap((press) => press.desk ?? [])]);
const kept = (key: string, where: () => Storage): string | null => {
  try {
    const desk = where().getItem(key);
    return desk !== null && OURS.has(desk) ? desk : null;
  } catch {
    return null;
  }
};
const keep = (key: string, where: () => Storage, desk: string | null): void => {
  try {
    if (desk === null) where().removeItem(key);
    else where().setItem(key, desk);
  } catch {
    // it holds for this page
  }
};
const inTab = (): Storage => sessionStorage,
  inBrowser = (): Storage => localStorage;

function seatAt(desk: string | null, box: string | null, take: Seat['take'], sits: boolean): Seat {
  return {
    desk,
    box,
    charts: desk === 'flow' ? CHARTS : [],
    take,
    sits: () => sits,
    gotUp() {
      if (sits) keep(HERE, inTab, null);
      sits = false;
    },
  };
}
/** The page loads again, or somebody opens it later: the desk that the film ends on, without anything they pressed there. Null: they never came from there. */
export function seatAgain(): Seat | null {
  const here = kept(HERE, inTab),
    desk = here ?? kept(BEGINS, inBrowser);
  return desk === null ? null : seatAt(desk, null, () => null, here !== null);
}
/** Nobody is signed in: they sit down at the desk that the film ends on, also when they never saw it. One they have set up themselves stays theirs. */
export const seatOfVisitor = (): Seat => seatAt(DESKS.get('2')!, null, () => null, false);
/** Where the app begins for whoever isn't signed in: at the desk, and on a phone with the page of Bitcoin. Home has an address of its own. */
export const beginsAt = (phone: boolean): string => hrefOf(phone ? COIN : DESK);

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
  keep(HERE, inTab, desk);
  if (desk !== null && desk === DESKS.get(said.get('layout') ?? '')) keep(BEGINS, inBrowser, desk);
  // A visitor has no room of their own yet: "Me" is the door, and it leads back to where they sit, as "Sign in" on the desk does.
  leave(press.to === 'me' ? signInAt({ pathname: stands, search: '', hash: '' }) : press.to ? hrefOf({ room: press.to }) : stands);
  return {
    signedIn: press.to === 'me' ? hrefOf({ room: 'account' }) : null,
    searches: press.searches === true,
    seat: seatAt(desk, press.box ?? null, take, desk !== null),
  };
}
