/**
 * The page that holds the products: Home with its rooms, the desk, on a phone the phone, and the door. One of them stands at a time, and each takes up
 * where its step of the browser's history left off, so Back, a reload and a link all open the same thing.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { NARROW, type NextPage } from '../app/next-paths';
import { pageSession, signOut } from '../features/session/page-session';
import type { Visit } from './base/house';
import { holdViewport } from './base/larger-text';
import { openAgainAt } from './base/open-again';
import { openSize } from './base/size';
import { useLive } from './base/use-live';
import { openWay, type Way } from './desk-way';
import { backFrom, doorBefore, drawn, drawnAt, hrefOf, inviteIn, otherDoor, signInAt, visitAt } from './places';
import type { Live, Plug } from './plug';
import type { AtDoor, DoorPart, In } from './ui/door';

const LOADS = {
  desk: () => import('./ui/desk'),
  home: () => import('./ui/glass'),
  phone: () => import('./ui/phone'),
  door: () => import('./ui/door'),
};
type Pages = { [K in NextPage]: Awaited<ReturnType<(typeof LOADS)[K]>>['default'] };
/** The products whose files are here. They are drawn at once: `lazy` would show an empty page for a third of a second first, even with the files in hand. */
const here: Partial<Pages> = {};
const bring = async <K extends NextPage>(is: K): Promise<void> => {
  const { default: page } = await LOADS[is]();
  here[is] = page as Pages[K];
};
const WalletCard = lazy(() => import('./ui/wallet'));

/** The sizes the owner picked: of the desk on his laptop and on his wide monitor, and of everything else. */
const FIRST = { desk: { sharp: 0.76, plain: 0.84 }, home: { sharp: 1, plain: 1 } };
/** How long the page that stands has the line and the processor for itself. */
const NEXT_MS = 4_000;
/** Nothing keeps two fingers from enlarging it. Every field is written in 16 pixels or more, so an iPhone doesn't enlarge the page by itself. */
const PHONE_PAGE = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
/** A phone stays one when it is turned on its side; a window that is drawn narrow becomes one. */
const small = (): boolean => Math.min(screen.width, screen.height) < NARROW || innerWidth < NARROW;
const standsAt = (at: Visit): NextPage => (at.room === 'door' ? 'door' : small() ? 'phone' : at.room === 'desk' ? 'desk' : 'home');
/** The files of the page this address opens. Whoever draws them waits for the same ones, and tells a failure there. */
export const comeAlong = (): void => void bring(standsAt(visitAt(location))).catch(() => undefined);

/** On Home a digit belongs to the amount that is open, never to the size of the page. */
const typing = (): boolean => document.querySelector('.glass [data-main]') !== null;
let standing: { is: NextPage; end(): void } | null = null;
/** Sets the page up for a product before its first draw, so that nothing jumps. */
function setUp(is: NextPage): void {
  if (standing?.is === is) return;
  standing?.end();
  const phone = is === 'phone' || (is === 'door' && small()),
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
/** The door hears it and takes this front away, unless a visitor may see it too. Then it stays, but not on the page of an account that nobody is in. */
const leaveAccount = (): void =>
  void signOut().then(() => {
    if (standing && visitAt(location).room === 'account') openAgainAt(hrefOf({ room: 'home' }));
  });
/** Whether today's app has the place: nothing here draws it yet. */
const elsewhere = (at: Visit): boolean => !drawn(at);

export function Front({ plug, door }: { plug: Plug; door: AtDoor }) {
  const [now, stand] = useState(() => {
    const at = visitAt(location);
    return { at, is: standsAt(at) };
  });
  // Its files aren't here yet: nothing stands there until they are, and a failure is told as `lazy` tells it.
  const [asked, look] = useState<{ why: unknown } | null>(null);
  if (asked?.why) throw asked.why;
  const { desk: Desk, home: Home, phone: Phone, door: AtTheDoor } = here as Pages,
    missing = !here[now.is];
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    const came = (why?: unknown): void => {
      if (!gone) look({ why });
    };
    bring(now.is).then(() => came(), came);
    return () => {
      gone = true;
    };
  }, [now.is, missing]);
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
  const go = useCallback((at: Visit, step: () => void) => {
    const is = standsAt(at);
    // The next product is there before the page changes, so nobody looks at an empty one.
    void bring(is).then(() => {
      const change = (): void => {
        step();
        setUp(is);
        flushSync(() => stand({ at, is }));
      };
      const was = standing?.is,
        way = was === 'home' && is === 'desk' ? 'in' : was === 'desk' && is === 'home' ? 'out' : null;
      if (!way || !between.current?.go(way, change)) change();
    }, reportError);
  }, []);
  const leave = useCallback(
    (to: Visit) => {
      // It leads back to where they are now.
      if (to.room === 'door') return go(to, () => history.pushState(null, '', signInAt(location)));
      if (!drawn(to)) return location.assign(hrefOf(to));
      go(to, () => history.pushState(null, '', hrefOf(to)));
    },
    [go],
  );
  const turn = useCallback((part?: DoorPart, going?: string) => {
    history.pushState(null, '', otherDoor(part, location, going));
    stand({ at: visitAt(location), is: 'door' });
  }, []);
  const lookAround = useCallback(() => leave({ room: small() ? 'home' : 'desk' }), [leave]);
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
      const at = visitAt(location),
        is = standsAt(at);
      if (is !== standing?.is || is === 'door') go(at, () => undefined);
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
    <Suspense fallback={null}>
      {missing ? null : now.is === 'door' ? (
        <AtTheDoor
          plug={plug}
          door={door}
          part={now.at.part as DoorPart | undefined}
          turn={turn}
          back={backFrom(location)}
          invite={inviteIn(location)}
          goOn={goOn}
          leave={lookAround}
        />
      ) : now.is === 'desk' ? (
        <Desk {...house} version={1} bolder at={now.at} here={moved} />
      ) : now.is === 'phone' ? (
        <Phone {...house} at={now.at} href={hrefOf} elsewhere={elsewhere} />
      ) : (
        <Home {...house} at={now.at} href={hrefOf} elsewhere={elsewhere} ahead={ahead} />
      )}
      {now.is === 'door' ? null : <Picking plug={plug} />}
    </Suspense>
  );
}

/** What the page needs first is asked for before anything is drawn. */
export function begin(): void {
  const door = doorBefore(location, pageSession.getState().session !== null);
  if (door) history.replaceState(null, '', door);
  setUp(standsAt(visitAt(location)));
  comeAlong();
}
