import {
  Component,
  lazy,
  Suspense,
  useRef,
  useState,
  type ComponentType,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { lazyPart, lazyRoom, retryFailedRooms, STAY_ON_PAGE } from '../shared/lazy-room';
import { Page, EmptyState, Button } from '../shared/ui';
import { RoomLoading } from './RoomLoading';
import { deskPairLabel, opensInPlace, resolveAlias, roomAtAddress, roomDescription, roomTitle, type Room } from './navigation';
import { useLocation, navigate, noteNotOffered, useNotOffered } from './location';
import { Shell } from './Shell';
import { WalletConnectionHost } from '../shared/wallet-connection-host';
import { useSession } from '../features/session/session';
import { ApplyView } from '../features/account/ApplyView';
import { AccountViewSync } from '../features/account/ViewSync';
import { appCopy } from './app-copy';
import { useKeepKeyboardFocusVisible } from '../shared/keyboard-focus';
import { useCustomerRoomArrival } from '../shared/room-arrival';
import { useEventListener, useWhenSet } from '../shared/outside';
import { useDocumentTitle } from '../shared/document-title';
import { betaAddressRedirect, hiddenFeatureFor, isDevBuild, type Feature } from './feature-registry';
import { betaRooms, useFollowBetaAccess } from './beta-volt';
import { LegacyRoom, preloadAccountRoutes, type LegacyArea } from './LegacyRoom';
import { matchPath } from './path-match';
import { preloadScreen, screens } from './screens';
import { shellCopy } from './shell-copy';
import { SessionNotice } from './SessionNotice';
import { SessionRetryPanel, SignInPanel } from './SignInPanel';
import { askForBank } from './ask-for-bank';
import { ARRIVAL_PATHS } from './desk-paths';
import { DESK_PATH, openWayIn, useWayIn, useWayInVisits } from './way-in';
import { publicAuthContext } from '../features/public/auth-context';
import { useProduct } from '../shared/product';

const loadPublic = () => import('../features/public/PublicRoutes').then((m) => ({ default: m.PublicRoutes }));
const loadProtocol = () => import('../features/protocol/ProtocolRoutes').then((m) => ({ default: m.ProtocolRoutes }));
const PublicRoutes = lazyRoom(loadPublic);
const VisitorHome = lazyRoom(() => import('../features/home/screen/VisitorHome'));
const SignInGate = lazyRoom(() => import('../features/public/way-in-desk/SignInGate').then((m) => ({ default: m.SignInGate })));
const WayInSheet = lazyRoom(() => import('../features/public/way-in/WayInSheet'));
const ProtocolRoutes = lazyRoom(loadProtocol);
const BetaAccessSync = lazyPart(() => import('./BetaAccess').then((m) => ({ default: m.BetaAccessSync })), STAY_ON_PAGE);
const DevFeatures = lazyRoom(() => import('./DevFeatures').then((m) => ({ default: m.DevFeatures })));
const VoltKit = lazyRoom(() => import('./kit/VoltKit'));
const NotFound = lazyRoom(() => import('./NotFound'));
const DesktopRoomFailure = lazy(() =>
  import('./products/desktop/room-failure').then(
    (m): { default: ComponentType<Failure> } => ({ default: m.DesktopRoomFailure }),
    () => ({ default: PlainRoomFailure }),
  ),
);
type Failure = { retry: () => void; bare: boolean };

class RoomBoundary extends Component<
  { children: ReactNode; bare?: boolean; resetKey?: string },
  { failed: boolean; lastResetKey?: string }
> {
  override state: { failed: boolean; lastResetKey?: string } = { failed: false, lastResetKey: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: { resetKey?: string }, state: { failed: boolean; lastResetKey?: string }) {
    if (props.resetKey === state.lastResetKey) return null;
    return { failed: false, lastResetKey: props.resetKey };
  }
  readonly retry = () => {
    retryFailedRooms();
    this.setState({ failed: false });
  };
  override render() {
    return this.state.failed ? <RoomFailure retry={this.retry} bare={this.props.bare ?? false} /> : this.props.children;
  }
}
function RoomFailure(props: Failure) {
  const plain = <PlainRoomFailure {...props} />;
  if (useProduct() !== 'desktop') return plain;
  return (
    <Suspense fallback={plain}>
      <DesktopRoomFailure {...props} />
    </Suspense>
  );
}
function PlainRoomFailure({ retry }: Failure) {
  const { t } = appCopy.useCopy();
  return (
    <div className="legacy-room">
      <Page title={t('This room could not open')}>
        <EmptyState title={t('The interface encountered an error')} action={<Button onClick={retry}>{t('Try again')}</Button>}>
          {t(
            'Try again to open this room. Trying again does not sign you out. An unconfirmed financial request must still be checked before retrying.',
          )}
        </EmptyState>
      </Page>
    </div>
  );
}

function DevRibbon({ feature }: { feature: Feature }) {
  const { t } = shellCopy.useCopy();
  return (
    <div className="dev-ribbon" role="note">
      {t('Hidden from customers: {reason}', { reason: feature.reason })}
    </div>
  );
}

const SIGN_IN_PAGES = new Set(['/login', '/findPwd', '/freeze/confirm']);
const DESKTOP_WAY_IN = /^\/(login|findPwd|confirm-email|freeze\/confirm|support\/guest)(\/|$)/;

function NotOfferedNote({ path }: { path: string }) {
  const { t, requestedLocale } = shellCopy.useCopy();
  const from = useNotOffered(path);
  const room = from ? roomAtAddress(from) : undefined;
  if (!from) return null;
  return (
    <p className="room-blocker" role="note" data-not-offered={from}>
      {t(
        betaRooms()
          ? '{page} is not offered in this beta, so this page opened instead.'
          : '{page} is no longer in the app, so this page opened instead.',
        { page: room ? roomTitle(room, requestedLocale) : t('That page') },
      )}
    </p>
  );
}

function legacyArea(room: Room): LegacyArea | undefined {
  return room.area === 'money' || room.area === 'trade' || room.area === 'pay' || room.area === 'more' || room.area === 'person'
    ? room.area
    : undefined;
}

export function App() {
  useKeepKeyboardFocusVisible();
  const { t, requestedLocale } = appCopy.useCopy();
  const address = useLocation();
  const current = opensInPlace(address) ?? address;
  const path = current.split('?')[0] ?? '/';
  const search = current.slice(path.length);
  const room = roomAtAddress(path);
  const { api, session, restoring, restoreFailed, retryRestore } = useSession();
  const desktop = useProduct() === 'desktop';
  const wayInDesk = desktop && room?.area === 'public' && DESKTOP_WAY_IN.test(path);
  const betaEnabled = betaRooms() !== undefined;
  useFollowBetaAccess();
  const dev = isDevBuild();
  const devFeatures = dev && path === '/dev/features';
  const voltKit = !room && path === '/kit';
  const hidden = hiddenFeatureFor(path, search);
  const wayIn = useWayIn();
  const wayInLink = useRef<HTMLAnchorElement | null>(null);
  useWhenSet(wayIn ? null : true, () => {
    const link = wayInLink.current;
    wayInLink.current = null;
    if (link?.isConnected && document.activeElement === document.body) link.focus({ preventScroll: true });
  });
  const visits = useWayInVisits();
  const arrival = ARRIVAL_PATHS.has(path);
  const sessionKnown = !restoring && !restoreFailed;
  useWhenSet(path === '/register' && sessionKnown && !session ? search : null, (query) => {
    const { invite, hasReturn, destination } = publicAuthContext(path, query);
    const email = new URLSearchParams(query).get('email')?.slice(0, 320);
    openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });
  });
  const openingHome = path === '/' && Boolean(session);
  const frameKey = path === '/' ? '/home' : path;
  const alias = desktop ? room?.alias : (room?.phoneAlias ?? room?.alias);
  const notOffered = alias || arrival ? undefined : (room?.gone ?? betaAddressRedirect(path));
  const signedInArrival = path === '/register' ? publicAuthContext(path, search).destination : '/home';
  const destination = session ? signedInArrival : DESK_PATH;
  const redirectTo = room && alias ? resolveAlias(room, path, search, alias) : arrival && sessionKnown ? destination : notOffered;
  useCustomerRoomArrival(path, devFeatures || !room || !['public', 'web3'].includes(room.area), Boolean(redirectTo));
  useWhenSet(redirectTo ?? null, (to) => {
    navigate(to.includes('#') ? to : to + location.hash, true);
    if (to === notOffered) noteNotOffered(path, to);
  });
  const pair = deskPairLabel(path);
  const coin = /^\/coin\/([A-Za-z0-9]+)\/?$/.exec(path)?.[1];
  const page = devFeatures
    ? 'Hidden features'
    : voltKit
      ? 'Volt kit'
      : pair
        ? `${pair} · Spot`
        : coin
          ? t('{name} price', { name: coin.toUpperCase() })
          : room
            ? roomTitle(room, requestedLocale)
            : t('Page not found');
  useDocumentTitle(`${page} · INTAFACED`);
  function followLink(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
    event.preventDefault();
    const visitor = !session && !restoring;
    if (visitor && (url.pathname === '/register' || (url.pathname === '/login' && !SIGN_IN_PAGES.has(path)))) {
      const { invite, hasReturn, destination } = publicAuthContext(url.pathname, url.search);
      if (!wayIn) wayInLink.current = anchor;
      return openWayIn({ step: 'start', invite, returnTo: hasReturn ? destination : undefined });
    }
    if (session && url.pathname === '/verification' && room?.area === 'trade') {
      if (!wayIn) wayInLink.current = anchor;
      return openWayIn({ step: 'checks' });
    }
    if (session && url.pathname === '/verification' && /^\/bank(\/|$)/.test(path)) void askForBank(api);
    navigate(url.pathname + url.search + url.hash);
  }
  const visitorHome = path === '/home' && !session && !restoring && !restoreFailed;
  const needsSession =
    room && !visitorHome && !(room.open && !restoreFailed) && ['home', 'money', 'pay', 'more', 'person'].includes(room.area);
  const guestSupport = path === '/support/new' && !session && !restoreFailed;
  const guestRequest = guestSupport && !desktop;
  const willRender = !needsSession || Boolean(session) || restoring;
  const quietLoad = (load?: () => Promise<unknown>) => void load?.().catch(() => undefined);
  function preloadAddress(href: string) {
    try {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return;
      const target = roomAtAddress(url.pathname);
      if (!target) return;
      if (target.screen) preloadScreen(target.screen);
      else if (target.area === 'public') quietLoad(PublicRoutes.preload);
      else if (target.area === 'web3') quietLoad(ProtocolRoutes.preload);
      else if (target.area === 'person') quietLoad(preloadAccountRoutes);
    } catch {}
  }
  function preloadLinkTarget(event: PointerEvent<HTMLDivElement> | FocusEvent<HTMLDivElement>) {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
    preloadAddress(anchor.href);
  }
  // Whoever leaves an account takes along what the frame held for them: its search, its messages. Signing in keeps the frame, because the
  // login page stands in it and still has to send the person on.
  const shellOwner = session ? `${session.userId}:${session.subAccountId ?? ''}` : null;
  const [shell, setShell] = useState({ owner: shellOwner, left: 0 });
  if (shell.owner !== shellOwner) setShell({ owner: shellOwner, left: shell.owner === null ? shell.left : shell.left + 1 });
  const [roomsWarmed, setRoomsWarmed] = useState(false);
  const warmPrimaryRooms = () => {
    if (roomsWarmed || !session) return;
    setRoomsWarmed(true);
    const run = () => {
      quietLoad(ProtocolRoutes.preload);
      preloadScreen('money');
      preloadScreen('home');
      preloadScreen('trade/futures');
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 600 });
    else setTimeout(run, 150);
  };
  useEventListener<globalThis.PointerEvent>(session && !roomsWarmed ? document : null, 'pointerdown', warmPrimaryRooms, {
    capture: true,
    passive: true,
  });
  useEventListener<globalThis.KeyboardEvent>(session && !roomsWarmed ? document : null, 'keydown', warmPrimaryRooms, {
    capture: true,
    passive: true,
  });
  useWhenSet(room && willRender && !arrival ? path : null, () => {
    if (!room) return;
    if (room.screen) preloadScreen(room.screen);
    else if (room.area === 'public') quietLoad(PublicRoutes.preload);
    else if (room.area === 'web3') quietLoad(ProtocolRoutes.preload);
    else if (room.area === 'person') quietLoad(preloadAccountRoutes);
  });
  const ribbon = dev && hidden && !devFeatures ? <DevRibbon feature={hidden} /> : null;
  const fallback = <RoomLoading label={t('Opening room')} path={path} />;
  const framedFallback = (
    <Shell door={room?.door} path={path}>
      {fallback}
    </Shell>
  );
  const area = room ? legacyArea(room) : undefined;
  let body: ReactNode;
  if (devFeatures)
    body = (
      <Suspense fallback={fallback}>
        <DevFeatures />
      </Suspense>
    );
  else if (voltKit)
    body = (
      <Suspense fallback={fallback}>
        <VoltKit />
      </Suspense>
    );
  else if (visitorHome)
    body = (
      <Suspense fallback={fallback}>
        <VisitorHome />
      </Suspense>
    );
  else if (needsSession && !session && restoreFailed)
    body = (
      <div className="legacy-room">
        <Page title={room ? roomTitle(room, requestedLocale) : t('Sign in')}>
          <SessionRetryPanel retry={retryRestore} />
        </Page>
      </div>
    );
  else if (needsSession && !session && desktop && room)
    body = (
      <Suspense fallback={fallback}>
        <SignInGate title={roomTitle(room, requestedLocale)} description={roomDescription(room, requestedLocale)} />
      </Suspense>
    );
  else if (needsSession && !session)
    body = (
      <div className="legacy-room">
        <Page title={room ? roomTitle(room, requestedLocale) : t('Sign in')}>
          <SignInPanel />
        </Page>
      </div>
    );
  else if (room?.screen) {
    const Screen = screens[room.screen];
    body = (
      <Suspense fallback={fallback}>
        <Screen path={path} search={search} params={matchPath(room.path, path) ?? {}} />
      </Suspense>
    );
  } else if (area) body = <LegacyRoom area={area} path={current} />;
  else if (room?.area === 'web3')
    body = (
      <Suspense fallback={fallback}>
        <ProtocolRoutes path={path} />
      </Suspense>
    );
  else
    body = (
      <Suspense fallback={fallback}>
        <NotFound path={path} />
      </Suspense>
    );
  const content = openingHome ? (
    framedFallback
  ) : redirectTo ? null : restoring ? (
    framedFallback
  ) : arrival && restoreFailed ? (
    <Shell key={shell.left} door={room?.door} path={path}>
      <SessionRetryPanel retry={retryRestore} />
    </Shell>
  ) : (room?.area === 'public' && (!room.publicFrame || wayInDesk)) || (guestSupport && desktop) ? (
    <Shell key={shell.left} door={undefined} path={path}>
      {ribbon}
      <NotOfferedNote path={path} />
      <RoomBoundary key={path}>
        <Suspense fallback={fallback}>
          <PublicRoutes path={path} search={search} framed />
        </Suspense>
      </RoomBoundary>
    </Shell>
  ) : room?.area === 'public' || guestRequest ? (
    path === '/findPwd' || path === '/confirm-email' ? (
      <>
        {ribbon}
        <SessionNotice />
        <RoomBoundary key={path}>
          <Suspense fallback={framedFallback}>
            <PublicRoutes path={path} search={search} />
          </Suspense>
        </RoomBoundary>
      </>
    ) : (
      <div className="legacy-room">
        {ribbon}
        <NotOfferedNote path={path} />
        <SessionNotice />
        <RoomBoundary key={path}>
          <Suspense fallback={framedFallback}>
            <PublicRoutes path={path} search={search} />
          </Suspense>
        </RoomBoundary>
      </div>
    )
  ) : (
    <Shell key={shell.left} door={room?.door ?? (room?.area === 'web3' ? 'Money' : undefined)} path={path}>
      {ribbon}
      <NotOfferedNote path={path} />
      <RoomBoundary key={path}>{body}</RoomBoundary>
    </Shell>
  );
  const coveredByModal = wayIn ? true : undefined;
  return (
    <WalletConnectionHost ownerKey={session?.userId ?? null}>
      <div
        onClick={followLink}
        onPointerOver={preloadLinkTarget}
        onFocus={preloadLinkTarget}
        aria-hidden={coveredByModal}
        inert={coveredByModal}
      >
        <ApplyView />
        <AccountViewSync />
        {betaEnabled ? (
          <Suspense fallback={null}>
            <BetaAccessSync />
          </Suspense>
        ) : null}
        <RoomBoundary key={visits} resetKey={frameKey} bare>
          {content}
        </RoomBoundary>
      </div>
      {wayIn ? (
        <div onClick={followLink}>
          <Suspense fallback={null}>
            <WayInSheet way={wayIn} />
          </Suspense>
        </div>
      ) : null}
    </WalletConnectionHost>
  );
}
