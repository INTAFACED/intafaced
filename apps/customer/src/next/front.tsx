/**
 * The page that holds the products: Home with its rooms, the desk, and on a phone the phone. One of them stands at a time, and each takes up
 * where its step of the browser's history left off, so Back, a reload and a link all open the same thing. The door is no page of its own: it lies
 * over the room it leads to, and that room stays where it is when somebody is through.
 */
import {
  Activity,
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { NARROW, type NextPage } from '../app/next-paths';
import { stopped } from '../app/stopped';
import { changedHands, pageSession, signOut } from '../features/session/page-session';
import { layDesk } from './base/around-desk';
import { tellAtTheDoor } from './base/ended-by-freeze';
import { around } from './base/around';
import { begunOrder } from './base/begun-order';
import { phoneAround } from './base/phone-around';
import type { Visit } from './base/house';
import { useBorrowed } from './base/borrowed';
import {
  DeskEntry,
  DeskSeat,
  DeskSize,
  listenForSearch,
  listenForSide,
  searchHeld,
  searchLine,
  type Entry,
  type Seat,
} from './base/desk-entry';
import { firstKeys } from './base/first-keys';
import { framed, letSee } from './base/first-picture';
import { holdViewport } from './base/larger-text';
import { openAgainAt } from './base/open-again';
import { outcomeWaits } from './base/handed';
import { FIRST, openSize, pageSize, sizeThen } from './base/size';
import { still } from './base/known';
import { drawUnseen, useLive, usePart } from './base/use-live';
import { beside, onceSeen } from './base/windows';
import { renewsItself } from './base/renews';
import { layOutHidden, leaving, seen } from './base/rest';
import { Settled } from './base/way';
import { BoxesAhead } from './base/boxes-ahead';
import { holdsLong } from '../shared/together';
import { freeMoments, thinLine } from './base/free';
import { askNow } from './base/ask-ahead';
import { askPublic, figuresRead } from './base/figures';
import { manual } from './base/manual';
import { lendFold, RESULT, whenDeskHere } from './base/fold-desk';
import type { Way } from './desk-way';
import { filmBehind } from './enter/film-behind';
import { onceSomebodyElse, pictureGone } from './base/film-picture';
import { seatAgain, takeFromFilm, type FromFilm } from './enter/from-film';
import { opensAhead } from '../data/page-away.ts';
import { lastOfTheFilm } from './enter/last-of-the-film';
import { useLate, whenStuck } from './enter/late';
import { Waiting } from './enter/waiting';
import { backFrom, behind, doorBefore, hrefOf, inviteIn, isOwn, joinIn, opensHome, otherDoor, signInAt, visitAt, whereIs } from './places';
import type { Live, Plug } from './plug';
import type { PayCame } from './plug/pay';
import type { AtDoor, DoorPart, In } from './ui/door';

/** The products. The door is no product: it lies over one. */
type Product = Exclude<NextPage, 'door'>;
const LOADS = {
  desk: async () => {
    const desk = import('./ui/desk');
    // From Home it opens through a picture of its own. Whoever opens the desk directly doesn't wait for that.
    if (standing?.is === 'home') await import('./desk-way').catch(() => undefined);
    return await desk;
  },
  home: () => import('./ui/glass'),
  // Whoever comes from the film arrives on a sheet of the phone, so its files come along.
  phone: async () => {
    const phone = await import('./ui/phone');
    if (film) await phone.sheetsHere().catch(() => undefined);
    return phone;
  },
  door: () => import('./ui/door'),
};
type Pages = { [K in NextPage]: Awaited<ReturnType<(typeof LOADS)[K]>>['default'] };
/** Those whose files are here. They are drawn at once: `lazy` would show an empty page for a third of a second first, even with the files in hand. */
const here: Partial<Pages> = {};
const loading: Partial<Record<NextPage, Promise<void>>> = {};
const warmDeskFonts = (): Promise<void> => {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts?.load) return Promise.resolve();
  // Avoid blank-text first frame on Desk's font-display:block face without ever stalling or rejecting navigation. One file holds every weight of it, and
  // the desk is written in no other: the letters of its two other finishes would be 87 kB that nobody sees.
  try {
    const load = fonts.load('400 12px Inter').then(
      () => undefined,
      () => undefined,
    );
    return Promise.race([load, new Promise<void>((r) => setTimeout(r, 120))]);
  } catch {
    return Promise.resolve();
  }
};
const bring = <K extends NextPage>(is: K): Promise<void> => {
  if (here[is]) return Promise.resolve();
  return (loading[is] ??= LOADS[is]()
    .then(async ({ default: page }) => {
      if (is === 'desk') await warmDeskFonts();
      here[is] = page as Pages[K];
    })
    .finally(() => {
      delete loading[is];
    }));
};
/** The desk's own first reads and drawing go before it. */
const REST_AFTER_MS = 1_500;
/** Home waits no longer than this for its figures before it is built behind the desk. */
const FIGURES_MS = 2_000;
/** On a thin line the room's files, twenty times the door's, would hold up the field somebody wants to type in. So they come after them. */
const behindDoor = (is: Product): Promise<void> => bring('door').then(() => bring(is));
const WalletCard = lazy(() => import('./ui/wallet'));
const TellHost = lazy(() => import('./ui/alerts/TellHere'));
const Manual = lazy(() => import('./manual/Sheet'));

/** Nothing keeps two fingers from enlarging it. Every field is written in 16 pixels or more, so an iPhone doesn't enlarge the page by itself. */
const PHONE_PAGE = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
/** A phone stays one when it is turned on its side; a window that is drawn narrow becomes one. */
const small = (): boolean => Math.min(screen.width, screen.height) < NARROW || innerWidth < NARROW;
/** `back`: where the door leads back to. It lies over that room, so whoever signs in from the desk still sees the desk. */
const productOf = (at: Visit, back = at.room === 'door' ? backFrom(location) : null): Product =>
  small() ? 'phone' : (at.room === 'door' ? behind(back, false) : at).room === 'desk' ? 'desk' : 'home';
/** The door lies over the product that stands already, whatever its address leads to: it changes only with the size of the screen. */
const staysUnder = (at: Visit, was: Product | undefined): was is Product => at.room === 'door' && !!was && (was === 'phone') === small();
/** Somebody who comes from the film, or null for everybody else. */
let film: FromFilm | null = null;
/** The desk they sit at because of it, also once the page has loaded again. */
let seat: Seat | null = null;
/** The first thing the app does with its address, so that nothing else reads what the film's link says. */
const hearFilm = (): FromFilm | null =>
  (film ??= takeFromFilm(location, (to) => history.replaceState(null, '', to), small(), {
    referrer: document.referrer,
    ahead: opensAhead(),
  }));
/** The files of the page this address opens. Whoever draws them waits for the same ones, and tells a failure there. */
export function comeAlong(): void {
  // Asked first: the film's link leaves the address, and the app begins to keep things here.
  const isNew = !small() && around.asks(location),
    onPhone = small() && phoneAround.asks(location);
  hearFilm();
  if (isNew) void bringAround();
  const at: Visit = isNew ? { room: 'desk' } : onPhone ? { room: 'markets' } : visitAt(location),
    is = productOf(at);
  void (at.room === 'door' ? behindDoor(is) : bring(is)).catch(() => undefined);
  // A direct desktop Home visit can bring Search alongside the page. Never make the page wait for it.
  if (is === 'home' && at.room === 'home' && !thinLine()) void import('./ui/glass/found').catch(() => undefined);
}

/** On Home a digit belongs to the amount that is open, never to the size of the page. Ignore hidden Activity subtrees. */
const typing = (): boolean => Array.from(document.querySelectorAll('.glass [data-main]')).some(seen);
let standing: { is: Product; end(): void } | null = null;
/** Whoever opens the desk by its address may ask for its search before it stands. */
let early: Entry | null = null;
/** Sets the page up for a product before its first draw, so that nothing jumps. */
function setUp(is: Product): void {
  if (standing?.is === is) return;
  standing?.end();
  const phone = is === 'phone',
    size = is === 'desk' ? 'desk' : 'home';
  document.documentElement.toggleAttribute('data-phone', phone);
  // The digits and signs of what they type for a search on its way belong to that, whoever listens first.
  const busy = (): boolean => searchHeld() || (is === 'home' && typing());
  standing = { is, end: phone ? holdViewport(PHONE_PAGE) : openSize(size, FIRST[size], busy) };
}

// ---------------------------------------------------------------- the page

interface Now {
  entry?: Entry;
  /** Where they are, as the address says it. */ at: Visit;
  is: Product;
  /** The room that stands. Under the door it is another one than the address says. */ room: Visit;
  /** Another number begins the product anew, in that room. */ n: number;
}
/** What stands next. Whoever comes to the door finds the room they came from behind it, and through it they are in that same room, unless they were going somewhere else. */
function next(at: Visit, was: Now | null, from = at.room === 'door' ? backFrom(location) : null): Now {
  const n = was?.n ?? 0;
  if (was?.at.room === 'door' && staysUnder(at, was.is)) return { ...was, at };
  const is = productOf(at, from);
  if (at.room === 'door') {
    const stands = was?.is === is;
    return { at, is, room: behind(from, stands), n: stands ? n : n + 1 };
  }
  const same = was?.is === is && (was.at.room !== 'door' || hrefOf(was.room) === hrefOf(at));
  return { at, is, room: at, n: same ? n : n + 1 };
}
/** What goes away is drawn a moment longer, so that it can go. */
const GOES_MS = 320;
function Leaves({
  on,
  size,
  children,
}: {
  on: boolean;
  /** The desk is drawn smaller than the door, which keeps its own size. */ size: number;
  children: ReactNode;
}) {
  const kept = useRef<ReactNode>(null),
    [stays, keep] = useState(on);
  if (on) kept.current = children;
  useEffect(() => {
    if (on) {
      keep(true);
      return;
    }
    const over = setTimeout(() => keep(false), GOES_MS);
    return () => clearTimeout(over);
  }, [on]);
  return on || stays ? (
    <div className={on ? undefined : 'ov-gone'} inert={!on} style={size === 1 ? undefined : { zoom: size }}>
      {kept.current}
    </div>
  ) : null;
}

const NOBODY: Live<boolean> = still({ is: 'known', value: false, at: 0 });
/** Which wallet is theirs can be asked on every page, so the card with that question belongs to none. */
function Picking({ plug }: { plug: Plug }) {
  const asked = useLive(plug.person?.picking ?? NOBODY);
  return 'value' in asked && asked.value ? (
    <Suspense fallback={null}>
      <WalletCard plug={plug} />
    </Suspense>
  ) : null;
}
const openAt = (to: Visit): void => location.assign(hrefOf(to));
/** Whoever is signed in is asked once for a way to be told with the app closed. The first page goes before it. */
function Tells({ plug, desk }: { plug: Plug; desk: boolean }) {
  const [soon, come] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => come(true), REST_AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  return soon ? (
    <Suspense fallback={null}>
      <TellHost plug={plug} desk={desk} go={openAt} />
    </Suspense>
  ) : null;
}
/** A page of the manual lies over every room, so an order that is being written stays as it is. */
function Explains({ is, size, leave }: { is: Now['is']; size: number; leave: (to: Visit) => void }) {
  const at = useSyncExternalStore(manual.watch, manual.read);
  return at ? (
    <Suspense fallback={null}>
      <Manual at={at} phone={is === 'phone'} desk={is === 'desk'} size={size} leave={leave} />
    </Suspense>
  ) : null;
}
const reload = (): void => location.reload();
/** Nobody stays in a room that holds only what is somebody's own. */
const leaveAccount = (plug: Plug): void =>
  void (plug.person?.can('sign out') ? plug.person.do({ do: 'sign out' }) : signOut()).then(() => {
    if (isOwn(visitAt(location))) openAgainAt(hrefOf({ room: 'home' }));
  });
const NO_LINK: Live<PayCame | null> = still({ is: 'known', value: null, at: 0 });
const NOTHING_READ: NonNullable<Plug['copy']>['now'] = still({ is: 'known', value: { at: 'none' as const }, at: 0 });
export function Front({ plug, door }: { plug: Plug; door: AtDoor }) {
  const size = useSyncExternalStore(pageSize.watch, pageSize.read);
  const shown = useSyncExternalStore(around.watch, around.read);
  const [now, stand] = useState(() => ({ ...next(visitAt(location), null), ...(early ? { entry: early } : {}) })),
    atDoor = now.at.room === 'door',
    doorIs = useRef(atDoor);
  doorIs.current = atDoor;
  // Derive account boundaries synchronously during render:
  // - `scope` increments on sign-out OR account switch to unmount hidden <Activity> products/rooms in the exact same commit (0 stale-DOM frames).
  // - `person` increments only on an account switch so signing out does not unmount the visible AccountForm before it reloads to Home or displays a freeze confirmation.
  const userId = useSyncExternalStore(pageSession.subscribe, () => pageSession.getState().session?.userId ?? null);
  const [account, setAccount] = useState<{ last: string | null; seen: string | null; scope: number; person: number }>({
    last: userId,
    seen: userId,
    scope: 0,
    person: 0,
  });
  useEffect(() => {
    if (userId === null) drawUnseen();
  }, [userId]);
  let scope = account.scope,
    person = account.person;
  if (userId !== account.last) {
    const left = account.last !== null;
    const changed = (userId !== null && account.seen !== null && userId !== account.seen) || changedHands();
    scope = left || changed ? account.scope + 1 : account.scope;
    person = changed ? account.person + 1 : account.person;
    setAccount({ last: userId, seen: userId ?? account.seen, scope, person });
  }
  // Remember which desktop products have been visited under this account scope so Desk <-> Home flips stay warm in <Activity>.
  // Clear kept desktop flags while on phone so narrow <-> wide resize never mounts an unmounted desktop product in hidden mode.
  const [kept, setKept] = useState<{ scope: number; home: boolean; desk: boolean }>(() => ({
    scope: 0,
    home: now.is === 'home',
    desk: now.is === 'desk',
  }));
  const keptNow =
    now.is === 'phone'
      ? { scope, home: false, desk: false }
      : kept.scope === scope
        ? {
            scope,
            home: kept.home || (now.is === 'home' && !!here.home),
            desk: kept.desk || (now.is === 'desk' && !!here.desk),
          }
        : {
            scope,
            home: now.is === 'home' && !!here.home,
            desk: now.is === 'desk' && !!here.desk,
          };
  const nextScope = keptNow.scope,
    nextHome = keptNow.home,
    nextDesk = keptNow.desk;
  useEffect(() => {
    if (kept.scope !== nextScope || kept.home !== nextHome || kept.desk !== nextDesk) {
      setKept({ scope: nextScope, home: nextHome, desk: nextDesk });
    }
    // Release paused WebGL contexts if an already-hidden Home unmounted on sign-out, account switch, or resize to phone.
    if (nextScope !== 0 || now.is === 'phone') {
      window.dispatchEvent(new Event('intafaced:reap-hidden'));
    }
  }, [kept.scope, kept.home, kept.desk, nextScope, nextHome, nextDesk, now.is]);
  const lastHomeRoom = useRef<Visit>(now.is === 'home' ? now.room : { room: 'home' });
  const lastDeskAt = useRef<Visit>({ room: 'desk' });
  if (now.is === 'home') lastHomeRoom.current = now.room;
  if (now.is === 'desk') lastDeskAt.current = atDoor ? now.room : now.at;
  // An account that somebody borrowed goes along to the desk, live and only to look at.
  const borrowed = useBorrowed(plug),
    chosen = useRef(borrowed);
  chosen.current = borrowed;
  const brings = usePart(plug.copy?.now ?? NOTHING_READ, (copy) => copy.at === 'read' && !!copy.visiting),
    link = usePart(plug.pay?.came ?? NO_LINK, (came) => came !== null);
  // Its files aren't here yet: nothing stands there until they are, and a failure is told as `lazy` tells it.
  const [asked, look] = useState<{ why: unknown } | null>(null);
  if (asked?.why) throw asked.why;
  const { desk: Desk, home: Home, phone: Phone, door: AtTheDoor } = here as Pages,
    first = atDoor ? 'door' : now.is,
    missing = !here[first],
    // Whoever comes from the film has the desk's empty boxes before them, and their quiet word, long before. Everybody else has its frame (`frame/`).
    late = useLate(missing, film || framed() ? 16_000 : undefined);
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    const came = (why?: unknown): void => {
      if (!gone) look({ why });
    };
    bring(first).then(() => came(), came);
    return () => {
      gone = true;
    };
  }, [first, missing]);
  // Whoever isn't signed in may press "Sign in" next, and anybody may go Home: those files come once the desk stands, and never before it. Then Home is
  // built, hidden and at rest, in the moments the desk leaves free: the first way there doesn't stand still to build it.
  const visits = usePart(plug.who, (who) => who.as === 'visitor'),
    // While they are shown around the desk's moments belong to the films.
    readies = now.is === 'desk' && !missing && !atDoor && !shown && visits.is === 'known',
    visitor = visits.is === 'known' && visits.value;
  useEffect(() => {
    if (!readies) return;
    const over = new AbortController(),
      home = async (): Promise<void> => {
        await bring('home');
        // An empty one would fill in the middle of the way there.
        await figuresRead(plug, FIGURES_MS, over.signal, !visitor);
        if (!over.signal.aborted) startTransition(() => setKept((was) => (was.desk && !was.home ? { ...was, home: true } : was)));
      };
    let soon: ReturnType<typeof setTimeout> | undefined;
    const seen = onceSeen(() => {
      soon = setTimeout(() => void (visitor ? bring('door').then(home, home) : home()).catch(() => undefined), REST_AFTER_MS);
    });
    return () => {
      over.abort();
      seen();
      clearTimeout(soon);
    };
  }, [readies, visitor, plug]);
  // And the desk behind Home, for the same reason: its first opening waited for its files and then for all of it to be built, one to four seconds.
  const buildsDesk = now.is === 'home' && !missing && !atDoor && !nextDesk && visits.is === 'known';
  useEffect(() => {
    if (!buildsDesk || thinLine()) return;
    const over = new AbortController(),
      free = freeMoments(over.signal);
    let soon: ReturnType<typeof setTimeout> | undefined;
    const desk = async (): Promise<void> => {
        await free();
        if (over.signal.aborted) return;
        await bring('desk');
        await free();
        if (!over.signal.aborted) startTransition(() => setKept((was) => (was.home && !was.desk ? { ...was, desk: true } : was)));
      },
      seen = onceSeen(() => {
        soon = setTimeout(() => void desk().catch(() => undefined), REST_AFTER_MS);
      });
    return () => {
      over.abort();
      seen();
      clearTimeout(soon);
    };
  }, [buildsDesk]);
  const waitsBelow = readies && nextHome;
  useEffect(() => {
    if (!waitsBelow) return;
    const gone = new AbortController();
    void import('./ui/glass/ahead')
      .then(({ getReady }) => getReady(sizeThen('home', FIRST.home), gone.signal))
      .catch(() => undefined)
      .then(freeMoments(gone.signal))
      .then(() => (gone.signal.aborted ? undefined : layOutHidden(sizeThen('home', FIRST.home))));
    return () => gone.abort();
  }, [waitsBelow]);
  const deskBelow = now.is === 'home' && !atDoor && nextDesk && kept.desk;
  useEffect(() => {
    if (!deskBelow) return;
    const gone = new AbortController();
    const free = freeMoments(gone.signal),
      lay = () => (gone.signal.aborted ? undefined : layOutHidden(sizeThen('desk', FIRST.desk)));
    // Its lists and charts learn how much room they have from the first time, and draw what fits. The second time lays that out.
    void free().then(lay).then(free).then(lay);
    return () => gone.abort();
  }, [deskBelow]);
  const between = useRef<Way | null>(null);
  useEffect(() => {
    const stop = whenDeskHere((way) => {
      between.current = way;
    });
    const lent = lendFold((change, there) => between.current?.go('out', change, there) ?? false);
    return () => {
      stop();
      lent();
      between.current?.close();
      between.current = null;
    };
  }, []);
  const ahead = useCallback((room: Visit['room']): void => {
    void bring(room === 'desk' ? 'desk' : 'home').catch(() => undefined);
  }, []);
  // The door comes first and never waits for the room behind it. That one comes as soon as its files are here, and gives way to the hand that types.
  const [roomsIn, draw] = useState(atDoor ? 0 : 1),
    product = now.is,
    stands = (roomsIn > 0 || !atDoor) && !!here[product],
    drawn = !missing && stands;
  useInsertionEffect(() => {
    if (drawn) letSee();
  }, [drawn]);
  useEffect(() => {
    if (!atDoor) draw((n) => n || 1);
    if (stands || !atDoor) return;
    let gone = false;
    behindDoor(product).then(
      () => (gone ? undefined : startTransition(() => draw((n) => n + 1))),
      // without it the door still opens, and whoever is through asks for the room again
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [stands, atDoor, product]);
  // What anybody may read is asked for while that room's files are still on their way: its prices then stand there as soon as it does.
  useEffect(() => {
    return atDoor ? askPublic(plug) : undefined;
  }, [atDoor, plug]);
  const opening = useRef<Entry | null>(early);
  const nav = useRef(0);
  /** Ends the wait for the files of the step before: only the newest one may start the page again. */
  const hangs = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      nav.current += 1;
      opening.current?.cancel();
      hangs.current?.();
    },
    [],
  );
  /** `from`: where they stand while they go to the door. `shown`: the browser itself already drew this step. */
  const go = useCallback((at: Visit, step: () => void, from?: string, shown = false) => {
    const turn = ++nav.current,
      is = doorIs.current && staysUnder(at, standing?.is) ? standing!.is : productOf(at, from),
      door = at.room === 'door',
      target = door ? 'door' : is;
    opening.current?.cancel();
    hangs.current?.();
    const run = (came: Entry | null): void => {
      // They went on to the search while the desk was on its way: what they write goes along with them.
      const line = came && !at.deskSearch ? searchLine() : null;
      if (line !== null) came?.cancel();
      const entry = line === null ? came : (opening.current = listenForSearch(line)),
        through = door || doorIs.current,
        change = (): void => {
          step();
          if (is !== standing?.is) leaving();
          setUp(is);
          flushSync(() => stand((was) => ({ ...next(at, was, from), ...(entry ? { entry } : {}) })));
        };
      const was = standing?.is,
        way = through ? null : was === 'home' && is === 'desk' ? 'in' : was === 'desk' && is === 'home' ? 'out' : null;
      // A key normally ends the reveal. If it arrived during the import, or the browser itself already showed the way there, nothing is left to animate.
      // What came of a recorded trade stands there before the desk goes: nobody looks at an empty Home.
      const there = way === 'out' && outcomeWaits() ? RESULT : undefined;
      if (!between.current?.go(shown || entry?.hasSide() ? null : way, change, there)) change();
    };
    // When the target module is already in memory, commit synchronously inside the press with zero microtask wait.
    const search = is === 'desk' && at.deskSearch ? listenForSearch(at.deskSearch) : null;
    if (here[target]) {
      opening.current = search;
      run(search);
      return;
    }
    const entry = search ?? (standing?.is === 'home' && !doorIs.current && !door && is === 'desk' ? listenForSide() : null);
    opening.current = entry;
    // Its files hang: the page starts again where they were going, as when they are gone.
    hangs.current = whenStuck(step);
    // The next product is there before the page changes, so nobody looks at an empty one.
    void bring(target).then(
      () => {
        if (nav.current !== turn) {
          entry?.cancel();
          return;
        }
        hangs.current?.();
        run(entry);
      },
      // Its files are gone, as after a new version: the page starts again where they were going.
      (why: unknown) => {
        entry?.cancel();
        if (nav.current !== turn) return;
        hangs.current?.();
        void stopped(why, step);
      },
    );
  }, []);
  /** Nobody is in, and the room holds only what is somebody's own. Who has one step left, such as opening their wallet, takes that one instead. */
  const closed = useCallback(
    (to: Visit): boolean => {
      const who = plug.who.read();
      return isOwn(to) && 'value' in who && who.value.as === 'visitor' && !who.value.next;
    },
    [plug],
  );
  const leave = useCallback(
    (to: Visit) => {
      const from = location.pathname + location.search + location.hash;
      // Signed in, they come to the room they pressed. Who closes the door is still where they are now.
      if (closed(to))
        return go({ room: 'door' }, () => history.pushState(null, '', signInAt(new URL(hrefOf(whereIs(to)), location.origin))), from);
      // "Sign in" itself leads back to where they are now.
      if (to.room === 'door') return go(to, () => history.pushState(null, '', signInAt(location, to.part)), from);
      // To the desk of a borrowed account they come with the trade they chose on Home.
      const asked = to.room === 'desk' && !to.market ? chosen.current?.borrowed?.asked.read() : undefined,
        market = asked && 'value' in asked ? asked.value.market : null,
        at = whereIs(market ? { ...to, market } : to);
      go(at, () => history.pushState(null, '', hrefOf(at)));
    },
    [go, closed],
  );
  // They ask to be shown around from wherever they are. It lies over the desk, so that is where it leads.
  const [, aroundCame] = useState(0);
  useEffect(() => around.fits(now.is !== 'phone'), [now.is]);
  const overDesk = useRef(false);
  useEffect(() => {
    if (shown !== 'open') return void (overDesk.current = false);
    // From the search line in it they went to another room: that is where they want to be.
    if (now.is === 'phone' || (overDesk.current && now.is !== 'desk')) return around.over();
    if (!Around) void bringAround().then(() => aroundCame((n) => n + 1));
    if (now.is === 'desk') overDesk.current = true;
    else leave({ room: 'desk' });
  }, [shown, now.is, leave]);
  // On a phone it stands there before the app does, and shows today's prices as soon as they are read.
  const guided = useSyncExternalStore(phoneAround.watch, phoneAround.stands),
    wants = guided && now.is === 'phone';
  useEffect(() => {
    if (!wants) return;
    let gone = false,
      off: (() => void) | undefined;
    void import('./ui/phone-around/live').then(
      ({ tellPrices }) => {
        if (!gone) off = tellPrices(plug);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      off?.();
    };
  }, [wants, plug]);
  useEffect(() => {
    // The window became a wide one, or they went to the door.
    if (guided && (now.is !== 'phone' || atDoor)) phoneAround.over();
  }, [guided, now.is, atDoor]);
  // The whole door is one step of the browser's back, whatever page of it stands: the room behind it counts on that one.
  const turn = useCallback((part?: DoorPart, going?: string) => {
    nav.current += 1;
    hangs.current?.();
    history.replaceState(null, '', otherDoor(part, location, going));
    stand((was) => next(visitAt(location), was));
  }, []);
  /** Back to the room behind it, or to the desk for whoever came from there. */
  const room = now.room,
    lookAround = useCallback(() => {
      const back = backFrom(location),
        from = back === null ? null : visitAt(new URL(back, location.origin)),
        to = from?.room === 'desk' ? from : room;
      go(to, () => history.replaceState(null, '', hrefOf(to)));
    }, [go, room]);
  /** Signed in: to the room they pressed, or back to where they were. `new` in what they come with says that the account was just made: whatever stands between that and a first room, stands here. */
  const goOn = useCallback(
    ({ back, new: isNew }: In) => {
      const asked = back ?? hrefOf({ room: 'home' }),
        to = isNew && opensHome(visitAt(new URL(asked, location.origin)), begunOrder.any()) ? hrefOf({ room: 'home' }) : asked,
        at = visitAt(new URL(to, location.origin));
      // Somebody else was in here before: nothing of theirs may stand on a page that is this person's.
      if (changedHands()) return location.replace(to);
      go(at, () => history.replaceState(null, '', to));
    },
    [go],
  );
  /** The address follows the desk's market. It stays one step of the browser's back, and whatever else it says stays in it. */
  const moved = useCallback((at: Visit) => {
    // Under the door the address is the door's.
    if (doorIs.current) return;
    if (at.market) {
      const url = new URL(location.href);
      url.searchParams.set('symbol', at.market);
      if (at.part !== 'stop') url.searchParams.delete('stop');
      history.replaceState(history.state, '', url);
    }
    stand((was) => ({ ...was, at }));
  }, []);
  useEffect(() => {
    // Home and the phone walk their own steps; this hears a step from one product to another, and one between the pages of the door.
    const back = (e?: PopStateEvent): void => {
      const at = visitAt(location);
      if (productOf(at) !== standing?.is || at.room === 'door' || doorIs.current)
        go(at, () => undefined, undefined, e?.hasUAVisualTransition);
    };
    let wide = innerWidth;
    const resized = (): void => {
      const was = wide;
      wide = innerWidth;
      if (was < NARROW !== wide < NARROW) back();
    };
    window.addEventListener('popstate', back);
    window.addEventListener('resize', resized);
    return () => {
      window.removeEventListener('popstate', back);
      window.removeEventListener('resize', resized);
    };
  }, [go]);
  // Nothing that only this page holds: the door, a way around, an account they look at, a window of a chart, an order or a payment without its answer.
  const quiet = useEffectEvent((): boolean => {
    if (atDoor || shown || guided || borrowed || beside.size || manual.read() || plug.mode === 'watching') return false;
    const who = plug.who.read();
    if (!('value' in who)) return false;
    if (who.value.as === 'visitor') return true;
    const holds = plug.holds.read(),
      moves = plug.money?.moves.read();
    return (
      holds.is === 'known' &&
      !holds.value.length &&
      // Where no page has asked for them, none was sent from here.
      !(moves && 'value' in moves && moves.value.some((move) => move.state === 'asking'))
    );
  });
  useEffect(() => renewsItself(() => quiet()), []);
  const out = useCallback(() => leaveAccount(plug), [plug]);
  // A freeze signed this device out. An open sheet would still name whom they were paying, so the page starts again at the door, which says why. Of where
  // they were only the room goes along.
  const ended = usePart(plug.who, (who) => who.ended === 'freeze'),
    frozenOut = ended.is === 'known' && ended.value;
  useEffect(() => {
    if (!frozenOut || doorIs.current) return;
    const door = signInAt(new URL(hrefOf({ room: visitAt(location).room }), location.origin)),
      go = (): void => location.replace(door);
    tellAtTheDoor();
    // A sheet that closes now takes its step of the browser's way back, and that would call this off.
    addEventListener('popstate', go);
    go();
    return () => removeEventListener('popstate', go);
  }, [frozenOut]);
  const house = useMemo(() => ({ plug, leave, out }), [plug, leave, out]);
  return (
    <>
      {late ? <Waiting files askNow={reload} /> : null}
      <Suspense fallback={null}>
        {!stands ? null : now.is === 'phone' ? (
          <Phone key={`${person}:${now.n}`} {...house} scope={scope} at={now.room} href={hrefOf} elsewhere={closed} under={atDoor} />
        ) : (
          <>
            <Settled is={now.is} />
            {keptNow.desk && Desk ? (
              <Activity key={`desk:${person}`} mode={now.is === 'desk' ? 'visible' : 'hidden'}>
                <DeskEntry.Provider value={now.is === 'desk' ? (now.entry ?? null) : null}>
                  <DeskSeat.Provider value={seat}>
                    <DeskSize.Provider value={sizeThen('desk', FIRST.desk)}>
                      <Desk
                        {...house}
                        plug={borrowed ?? plug}
                        scope={scope}
                        version={1}
                        bolder
                        at={lastDeskAt.current}
                        here={moved}
                        ahead={ahead}
                        under={now.is === 'desk' && (atDoor || shown === 'open')}
                      />
                    </DeskSize.Provider>
                  </DeskSeat.Provider>
                </DeskEntry.Provider>
              </Activity>
            ) : null}
            {keptNow.home && Home ? (
              <BoxesAhead key={`home:${person}`}>
                <Activity mode={now.is === 'home' ? 'visible' : 'hidden'}>
                  <DeskEntry.Provider value={now.is === 'home' ? (now.entry ?? null) : null}>
                    <Home
                      {...house}
                      scope={scope}
                      at={now.is === 'home' ? now.room : lastHomeRoom.current}
                      href={hrefOf}
                      elsewhere={closed}
                      ahead={ahead}
                      under={now.is === 'home' ? atDoor : false}
                    />
                  </DeskEntry.Provider>
                </Activity>
              </BoxesAhead>
            ) : null}
          </>
        )}
        {atDoor || shown || guided ? null : <Picking plug={plug} />}
        {userId && !atDoor ? <Tells key={userId} plug={plug} desk={now.is === 'desk'} /> : null}
      </Suspense>
      {atDoor ? null : <Explains is={now.is} size={now.is === 'desk' && size ? 1 / size : 1} leave={leave} />}
      {shown && Around && now.is === 'desk' && !atDoor ? <Around own={userId !== null} prices={plug} entry={now.entry ?? null} /> : null}
      <Leaves on={atDoor && !missing} size={now.is === 'desk' && size ? 1 / size : 1}>
        <Suspense fallback={null}>
          <AtTheDoor
            door={door}
            part={now.at.part as DoorPart | undefined}
            turn={turn}
            back={backFrom(location)}
            invite={inviteIn(location)}
            goOn={goOn}
            leave={lookAround}
            alone={!stands}
            brings={brings.is === 'known' && brings.value}
            link={link.is === 'known' && link.value}
          />
        </Suspense>
      </Leaves>
    </>
  );
}

/** The way around that a new person gets, a file of its own. Without it their desk simply stands there. */
let Around: ComponentType<{ own?: boolean; prices?: Pick<Plug, 'markets' | 'quotes'>; entry?: Entry | null }> | null = null;
const bringAround = (): Promise<void> =>
  import('./ui/around').then(
    ({ default: it }) => void (Around = it),
    () => around.over(),
  );

/** What the page needs first is asked for before anything is drawn. */
export function begin(): void {
  onceSomebodyElse(pageSession, pictureGone);
  const signedIn = pageSession.getState().session !== null,
    entry = hearFilm(),
    came = entry?.bookmark ? null : entry;
  seat = entry?.seat ?? seatAgain();
  // Whoever is signed in goes to their own account where a visitor stands at the door.
  if (signedIn && came?.signedIn) history.replaceState(null, '', came.signedIn);
  // It ends at the desk, so the desk is what stands behind it.
  if (around.begin(signedIn)) {
    // The word that asked for it is heard, and leaves the address: a reload or a link that is passed on opens the desk.
    const without = new URL(location.href);
    without.searchParams.delete('around');
    if (without.href !== location.href) history.replaceState(null, '', without.href);
    if (visitAt(location).room !== 'desk') history.replaceState(null, '', hrefOf({ room: 'desk' }));
    // Whoever chose a desk in the film sits down at that one.
    if (!seat?.desk) layDesk();
  }
  // On a phone it ends at Markets.
  if (phoneAround.begin(signedIn)) history.replaceState(null, '', hrefOf({ room: 'markets' }));
  const join = joinIn(location);
  if (join) history.replaceState(null, '', join);
  const door = doorBefore(location, signedIn);
  if (door) history.replaceState(null, '', door);
  const at = visitAt(location),
    is = productOf(at);
  setUp(is);
  const asked = firstKeys(is === 'home');
  if (is === 'desk' && at.room !== 'door') early = asked ?? listenForSearch(came?.searches ? '' : null);
  else if (is === 'home' && at.room !== 'door') early = asked;
  else asked?.cancel();
  // The door stands there before the room behind it, and its first press is meant for it.
  if (came && at.room !== 'door') lastOfTheFilm();
  // The phone walks its own steps.
  if (is !== 'phone') filmBehind(came !== null && at.room === 'desk');
  if (came && at.room === 'desk' && opensAhead())
    void import('./enter/shown-ahead').then(({ showAhead }) => showAhead()).catch(() => undefined);
  comeAlong();
}

/** The first chart of a linked desk can ask while its code and the list of markets are still arriving. This is only a hint:
 * the desk chooses its market and interval as usual, and only that exact feed shares the read. */
export function askFirstChart(plug: Plug): void {
  const chart = seat?.charts[0];
  if (!chart || !seat?.sits() || small()) return;
  const at = visitAt(location);
  if (at.room !== 'desk') return;
  const market = at.market ?? `${chart.coin}-PERP`;
  if (at.market) {
    // On reload only use an exact symbol from the listing, never arbitrary text from the address.
    const markets = plug.markets.read();
    if (!('value' in markets) || !markets.value.some((m) => m.id === market)) return;
  }
  askNow(plug.candles(market, chart.step, 'chart'), true);
  const linked = seat.charts.slice(1).filter((panel) => panel.coin === chart.coin);
  if (!linked.length || plug.borrowed || plug.replayAt !== undefined) return;
  // A separate turn keeps the first chart out of the batch for the two smaller ones.
  setTimeout(() => {
    const now = visitAt(location);
    if (!seat?.sits() || small() || now.room !== 'desk' || now.market !== at.market) return;
    // A saved arrangement can replace either interval. Let its panels ask for exactly what they show.
    const saved = plug.kept?.<unknown>('desk:boxes', null).read();
    if (saved && (saved.is !== 'known' || saved.value !== null)) return;
    for (const panel of linked) askNow(plug.candles(market, panel.step, 'chart'), true);
  });
}

/** The long lists wait no longer than this for the total. */
const TOTAL_FIRST_MS = 2_500;
/**
 * What Home says first is asked for as soon as the app knows whose Home it is, and not only once it stands there without it: on a busy computer the page's
 * first picture took over a second, and only then the account was asked. They look at it already, so nothing is asked that they don't see.
 */
export function askFirstHome(plug: Plug): void {
  if (pageSession.getState().session === null || visitAt(location).room !== 'home') return;
  const { money } = plug;
  holdsLong(
    new Promise((over) => {
      let off: (() => void) | null = null;
      const end = (): void => {
          clearTimeout(late);
          off?.();
          over();
        },
        late = setTimeout(end, TOTAL_FIRST_MS),
        look = (): void => {
          if (plug.holdings.read().is !== 'loading') end();
        };
      off = plug.holdings.watch(look);
      look();
    }),
  );
  for (const feed of [plug.holdings, plug.account, plug.positions, plug.dangers, plug.events, money?.ways, money?.moves]) askNow(feed);
}
