/**
 * The page that holds the products: Home with its rooms, the desk, and on a phone the phone. One of them stands at a time, and each takes up
 * where its step of the browser's history left off, so Back, a reload and a link all open the same thing. The door is no page of its own: it lies
 * over the room it leads to, and that room stays where it is when somebody is through.
 */
import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { NARROW, type NextPage } from '../app/next-paths';
import { stopped } from '../app/stopped';
import { pageSession, signOut } from '../features/session/page-session';
import type { Visit } from './base/house';
import { holdViewport } from './base/larger-text';
import { openAgainAt } from './base/open-again';
import { openSize } from './base/size';
import { useLive, usePart } from './base/use-live';
import { openWay, type Way } from './desk-way';
import { backFrom, behind, doorBefore, drawn, drawnAt, hrefOf, inviteIn, isOwn, otherDoor, signInAt, visitAt, whereIs } from './places';
import type { Live, Plug } from './plug';
import type { AtDoor, DoorPart, In } from './ui/door';

/** The products. The door is no product: it lies over one. */
type Product = Exclude<NextPage, 'door'>;
const LOADS = {
  desk: () => import('./ui/desk'),
  home: () => import('./ui/glass'),
  phone: () => import('./ui/phone'),
  door: () => import('./ui/door'),
};
type Pages = { [K in NextPage]: Awaited<ReturnType<(typeof LOADS)[K]>>['default'] };
/** Those whose files are here. They are drawn at once: `lazy` would show an empty page for a third of a second first, even with the files in hand. */
const here: Partial<Pages> = {};
const bring = async <K extends NextPage>(is: K): Promise<void> => {
  const { default: page } = await LOADS[is]();
  here[is] = page as Pages[K];
};
/** The page that this address opens. Its glass starts now, while the server is still asked who this is. */
const bringFirst = async (is: Product): Promise<void> => {
  await bring(is);
  if (is === 'home') (await LOADS.home()).startAhead();
};
/** On a thin line the room's files, twenty times the door's, would hold up the field somebody wants to type in. So they come after them. */
const behindDoor = (is: Product): Promise<void> => bring('door').then(() => bringFirst(is));
const WalletCard = lazy(() => import('./ui/wallet'));

/** The sizes the owner picked: of the desk on his laptop and on his wide monitor, and of everything else. */
const FIRST = { desk: { sharp: 0.76, plain: 0.84 }, home: { sharp: 1, plain: 1 } };
/** How long the page that stands has the line and the processor for itself. */
const NEXT_MS = 4_000;
/** Nothing keeps two fingers from enlarging it. Every field is written in 16 pixels or more, so an iPhone doesn't enlarge the page by itself. */
const PHONE_PAGE = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
/** A phone stays one when it is turned on its side; a window that is drawn narrow becomes one. */
const small = (): boolean => Math.min(screen.width, screen.height) < NARROW || innerWidth < NARROW;
const productOf = (at: Visit): Product => (small() ? 'phone' : at.room === 'desk' ? 'desk' : 'home');
/** The files of the page this address opens. Whoever draws them waits for the same ones, and tells a failure there. */
export function comeAlong(): void {
  const at = visitAt(location),
    is = productOf(at);
  void (at.room === 'door' ? behindDoor(is) : bringFirst(is)).catch(() => undefined);
}

/** On Home a digit belongs to the amount that is open, never to the size of the page. */
const typing = (): boolean => document.querySelector('.glass [data-main]') !== null;
let standing: { is: Product; end(): void } | null = null;
/** Sets the page up for a product before its first draw, so that nothing jumps. */
function setUp(is: Product): void {
  if (standing?.is === is) return;
  standing?.end();
  const phone = is === 'phone',
    size = is === 'desk' ? 'desk' : 'home';
  document.documentElement.toggleAttribute('data-phone', phone);
  standing = { is, end: phone ? holdViewport(PHONE_PAGE) : openSize(size, FIRST[size], is === 'home' ? typing : undefined) };
}
export function takeDown(): void {
  standing?.end();
  standing = null;
  document.documentElement.removeAttribute('data-phone');
}

// ---------------------------------------------------------------- the page

interface Now {
  /** Where they are, as the address says it. */ at: Visit;
  is: Product;
  /** The room that stands. Under the door it is another one than the address says. */ room: Visit;
  /** Another number begins the product anew, in that room. */ n: number;
}
/** What stands next. Whoever comes to the door finds the room they came from behind it, and through it they are in that same room, unless they were going somewhere else. */
function next(at: Visit, was: Now | null): Now {
  const is = productOf(at),
    n = was?.n ?? 0;
  if (at.room === 'door') {
    const stands = was?.is === is;
    if (stands && was.at.room === 'door') return { ...was, at };
    return { at, is, room: behind(backFrom(location), stands), n: stands ? n : n + 1 };
  }
  const same = was?.is === is && (was.at.room !== 'door' || hrefOf(was.room) === hrefOf(at));
  return { at, is, room: at, n: same ? n : n + 1 };
}
/** What goes away is drawn a moment longer, so that it can go. */
const GOES_MS = 320;
function Leaves({ on, children }: { on: boolean; children: ReactNode }) {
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
    <div className={on ? undefined : 'ov-gone'} inert={!on}>
      {kept.current}
    </div>
  ) : null;
}

const NOBODY: Live<boolean> = { read: () => NOT_ASKED, watch: () => () => undefined };
const NOT_ASKED = { is: 'known', value: false, at: 0 } as const;
/** Which wallet is theirs can be asked on every page, so the card with that question belongs to none. */
function Picking({ plug }: { plug: Plug }) {
  const asked = useLive(plug.person?.picking ?? NOBODY);
  return 'value' in asked && asked.value ? (
    <Suspense fallback={null}>
      <WalletCard plug={plug} />
    </Suspense>
  ) : null;
}
/** The door hears it and takes this front away, unless a visitor may see it too. Then it stays, but not in a room that holds only what is somebody's own. */
const leaveAccount = (): void =>
  void signOut().then(() => {
    if (standing && isOwn(visitAt(location))) openAgainAt(hrefOf({ room: 'home' }));
  });
const NOTHING_READ: NonNullable<Plug['copy']>['now'] = {
  read: () => ({ is: 'known', value: { at: 'none' }, at: 0 }),
  watch: () => () => undefined,
};
export function Front({ plug, door }: { plug: Plug; door: AtDoor }) {
  const [now, stand] = useState(() => next(visitAt(location), null)),
    atDoor = now.at.room === 'door',
    doorIs = useRef(atDoor);
  doorIs.current = atDoor;
  // The list of markets says whether this is the practice exchange.
  const known = usePart(plug.markets, (all) => all.length > 0);
  const brings = usePart(plug.copy?.now ?? NOTHING_READ, (copy) => copy.at === 'read' && !!copy.visiting);
  // Its files aren't here yet: nothing stands there until they are, and a failure is told as `lazy` tells it.
  const [asked, look] = useState<{ why: unknown } | null>(null);
  if (asked?.why) throw asked.why;
  const { desk: Desk, home: Home, phone: Phone, door: AtTheDoor } = here as Pages,
    first = atDoor ? 'door' : now.is,
    missing = !here[first];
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
  const between = useRef<Way | null>(null);
  useEffect(() => {
    const it = openWay();
    between.current = it;
    return () => it.close();
  }, []);
  const ahead = useCallback((room: Visit['room']): void => {
    void bring(room === 'desk' ? 'desk' : 'home').catch(() => undefined);
  }, []);
  // Once this page has had its start, the files of the other one come too: the first press on it then waits for nothing.
  useEffect(() => {
    if (now.is === 'phone') return;
    const soon = setTimeout(() => ahead(now.is === 'desk' ? 'home' : 'desk'), NEXT_MS);
    return () => clearTimeout(soon);
  }, [now.is, ahead]);
  // The door comes first and never waits for the room behind it. That one comes as soon as its files are here, and gives way to the hand that types.
  const [roomsIn, draw] = useState(atDoor ? 0 : 1),
    product = now.is,
    stands = (roomsIn > 0 || !atDoor) && !!here[product];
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
    if (!atDoor) return;
    const { quotes, daily } = plug,
      stops = [quotes, daily?.moved(), daily?.board, daily?.assets, daily?.paths?.('1D')].flatMap(
        (read) => read?.watch(() => undefined) ?? [],
      );
    return () => {
      for (const stop of stops) stop();
    };
  }, [atDoor, plug]);
  const go = useCallback((at: Visit, step: () => void) => {
    const is = productOf(at),
      door = at.room === 'door';
    // The next product is there before the page changes, so nobody looks at an empty one.
    void bring(door ? 'door' : is).then(
      () => {
        const through = door || doorIs.current,
          change = (): void => {
            step();
            setUp(is);
            flushSync(() => stand((was) => next(at, was)));
          };
        const was = standing?.is,
          way = through ? null : was === 'home' && is === 'desk' ? 'in' : was === 'desk' && is === 'home' ? 'out' : null;
        if (!way || !between.current?.go(way, change)) change();
        // Its files are gone, as after a new version: the page starts again where they were going.
      },
      (why: unknown) => void stopped(why, step),
    );
  }, []);
  /** Nobody is in, and the room holds only what is somebody's own. Who has one step left, such as opening their wallet, takes that one instead. */
  const closed = useCallback(
      (to: Visit): boolean => {
        const who = plug.who.read();
        return isOwn(to) && 'value' in who && who.value.as === 'visitor' && !who.value.next;
      },
      [plug],
    ),
    /** Whether the place isn't theirs to walk to by themselves: nothing here draws it yet, or the door stands before it. */
    elsewhere = useCallback((to: Visit): boolean => !drawn(to) || closed(to), [closed]);
  const leave = useCallback(
    (to: Visit) => {
      // It leads back to where they are now.
      if (closed(to)) return go({ room: 'door' }, () => history.pushState(null, '', signInAt(location)));
      if (to.room === 'door') return go(to, () => history.pushState(null, '', signInAt(location, to.part)));
      const at = whereIs(to);
      go(at, () => history.pushState(null, '', hrefOf(at)));
    },
    [go, closed],
  );
  // The whole door is one step of the browser's back, whatever page of it stands: the room behind it counts on that one.
  const turn = useCallback((part?: DoorPart, going?: string) => {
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
  /** Signed in: back to where they were. `new` in what they come with says that the account was just made: whatever stands between that and a first room, stands here. */
  const goOn = useCallback(
    ({ back }: In) => {
      const to = back ?? hrefOf({ room: 'home' }),
        at = visitAt(new URL(to, location.origin));
      if (!drawnAt(to)) return location.replace(to);
      go(at, () => history.replaceState(null, '', to));
    },
    [go],
  );
  /** The address follows the desk's market. It stays one step of the browser's back, and whatever else it says stays in it. */
  const moved = useCallback((at: Visit) => {
    if (at.market) {
      const url = new URL(location.href);
      url.searchParams.set('symbol', at.market);
      history.replaceState(history.state, '', url);
    }
    stand((was) => ({ ...was, at }));
  }, []);
  useEffect(() => {
    // Home and the phone walk their own steps; this hears a step from one product to another, and one between the pages of the door.
    const back = (): void => {
      const at = visitAt(location);
      if (productOf(at) !== standing?.is || at.room === 'door' || doorIs.current) go(at, () => undefined);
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
  const house = useMemo(() => ({ plug, leave, out: leaveAccount }), [plug, leave]);
  return (
    <>
      <Suspense fallback={null}>
        {!stands ? null : now.is === 'desk' ? (
          <Desk {...house} version={1} bolder at={now.at} here={moved} />
        ) : now.is === 'phone' ? (
          <Phone key={now.n} {...house} at={now.room} href={hrefOf} elsewhere={elsewhere} under={atDoor} />
        ) : (
          <Home key={now.n} {...house} at={now.room} href={hrefOf} elsewhere={elsewhere} ahead={ahead} under={atDoor} />
        )}
        {atDoor ? null : <Picking plug={plug} />}
      </Suspense>
      <Leaves on={atDoor && !missing}>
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
            asks={known.is === 'known' && plug.mode !== 'practice'}
          />
        </Suspense>
      </Leaves>
    </>
  );
}

/** What the page needs first is asked for before anything is drawn. */
export function begin(): void {
  const door = doorBefore(location, pageSession.getState().session !== null);
  if (door) history.replaceState(null, '', door);
  setUp(productOf(visitAt(location)));
  comeAlong();
}
