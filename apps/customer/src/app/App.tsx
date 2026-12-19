import { Box } from '../proto/box/Box';
import { TRIAL } from '../proto/box/trial';
import { Component, lazy, Suspense, useRef, type MouseEvent, type ReactNode } from 'react';
import { lazyRoom, retryFailedRooms } from '../shared/lazy-room';
import { Page, EmptyState, Button } from '../shared/ui';
import { RoomLoading } from './RoomLoading';
import { deskPairLabel, findRoom, opensInPlace, resolveAlias, roomTitle, type Room } from './navigation';
import { useLocation, navigate, noteNotOffered, useNotOffered } from './location';
import { Shell } from './Shell';
import { preloadMerchantChrome } from './TopBar';
import { useSession } from '../features/session/session';
import { ApplyView } from '../features/account/ApplyView';
import { AccountViewSync } from '../features/account/ViewSync';
import { appCopy } from './app-copy';
import { useKeepKeyboardFocusVisible } from '../shared/keyboard-focus';
import { useCustomerRoomArrival } from '../shared/room-arrival';
import { useWhenSet } from '../shared/outside';
import { useDocumentTitle } from '../shared/document-title';
import { betaAddressRedirect, blockedFeatureFor, hiddenFeatureFor, isDevBuild, type Feature } from './feature-registry';
import { betaRooms, useFollowBetaAccess } from './beta-volt';
import { LegacyRoom, preloadAccountRoutes, type LegacyArea } from './LegacyRoom';
import { matchPath } from './path-match';
import { preloadScreen, screens } from './screens';
import { shellCopy } from './shell-copy';
import { waitsForCopy, type WaitsFor } from './waits-for-copy';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { SessionNotice } from './SessionNotice';
import { inExchangeFrame, rememberShellRoute } from '../features/protocol/shell-state';
import { teamConsoleHref } from './team-console-href';
import { SessionRetryPanel, SignInPanel } from './SignInPanel';
import { askForBank } from './ask-for-bank';
import { DESK_PATH, openWayIn, useWayIn, useWayInVisits } from './way-in';
import { publicAuthContext } from '../features/public/auth-context';
import { matchMoreRoute } from '../features/more/more-room-routes';

const loadPublic = () => import('../features/public/PublicRoutes').then((m) => ({ default: m.PublicRoutes }));
const loadProtocol = () => import('../features/protocol/ProtocolRoutes').then((m) => ({ default: m.ProtocolRoutes }));
const loadWeb3Shell = () => import('./Web3Shell').then((m) => ({ default: m.Web3Shell }));
const PublicRoutes = lazyRoom(loadPublic);
const SharedResultRoute = lazyRoom(() => import('../features/quant/SharedResultRoute'));
const WayInSheet = lazyRoom(() => import('../features/public/way-in/WayInSheet'));
const ProtocolRoutes = lazyRoom(loadProtocol);
const Web3Shell = lazyRoom(loadWeb3Shell);
const TeamDesk = lazyRoom(() => import('./TeamDesk').then((m) => ({ default: m.TeamDesk })));
const BetaAccessSync = lazy(() => import('./BetaAccess').then((m) => ({ default: m.BetaAccessSync })));
const DevFeatures = lazyRoom(() => import('./DevFeatures').then((m) => ({ default: m.DevFeatures })));
const VoltKit = lazyRoom(() => import('./kit/VoltKit'));
const NotFound = lazyRoom(() => import('./NotFound'));

class RoomBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  readonly retry = () => {
    retryFailedRooms();
    this.setState({ failed: false });
  };
  override render() {
    return this.state.failed ? <RoomFailure retry={this.retry} /> : this.props.children;
  }
}
function RoomFailure({ retry }: { retry: () => void }) {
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

function RoomBlocker({ feature, waitsFor }: { feature: Feature; waitsFor: WaitsFor }) {
  const { t } = shellCopy.useCopy();
  const reasons = waitsForCopy.useCopy();
  return (
    <p className="room-blocker" role="note" data-room-blocker={feature.id}>
      {t('Waits for: {reason}', { reason: reasons.t(waitsFor) })}
    </p>
  );
}

function NotOfferedNote({ path }: { path: string }) {
  const { t, requestedLocale } = shellCopy.useCopy();
  const from = useNotOffered(path);
  const room = from ? findRoom(from) : undefined;
  if (!from) return null;
  return (
    <p className="room-blocker" role="note" data-not-offered={from}>
      {t('{page} ({address}) is not offered in this beta, so this page opened instead.', {
        page: room ? roomTitle(room, requestedLocale) : t('That page'),
        address: from,
      })}
    </p>
  );
}

const isAcademyPath = (path: string) => path === '/academy' || path.startsWith('/academy/');
const isQuantPreviewPath = (path: string) => path === '/quant/editor' || path === '/quant/tester' || path === '/quant/optimise';
const isLaunchCataloguePath = (path: string) => {
  if (path === '/launch') return true;
  const hit = matchMoreRoute(path);
  return hit?.route.room === 'launch' && hit.route.kind === 'detail' && hit.id !== undefined;
};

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
  const room = findRoom(path);
  const web3Frame = room?.area === 'web3' && !inExchangeFrame(path);
  const { api, session, restoring, restoreFailed, retryRestore } = useSession();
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
  const arrival = path === '/' || path === '/register';
  const sessionKnown = !restoring && !restoreFailed;
  useWhenSet(path === '/register' && sessionKnown && !session ? search : null, (query) => {
    const { invite, hasReturn, destination } = publicAuthContext(path, query);
    const email = new URLSearchParams(query).get('email')?.slice(0, 320);
    openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });
  });
  const openingHome = path === '/' && Boolean(session);
  const notOffered = room?.alias || arrival ? undefined : betaAddressRedirect(path);
  const signedInArrival = path === '/register' ? publicAuthContext(path, search).destination : '/home';
  const destination = session ? signedInArrival : DESK_PATH;
  const redirectTo = room?.alias ? resolveAlias(room, path, search) : arrival && sessionKnown ? destination : notOffered;
  useCustomerRoomArrival(path, devFeatures || !room || !['public', 'team', 'web3'].includes(room.area), Boolean(redirectTo));
  const teamHref = room?.area === 'team' ? teamConsoleHref(current, import.meta.env.VITE_TEAM_URL, import.meta.env.DEV) : undefined;
  useWhenSet(redirectTo ?? null, (to) => {
    navigate(to.includes('#') ? to : to + location.hash, true);
    if (to === notOffered) noteNotOffered(path, to);
  });
  useWhenSet(room && !redirectTo && !['public', 'team'].includes(room.area) ? path : null, rememberShellRoute);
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
  const needsSession =
    room &&
    ['home', 'money', 'pay', 'more', 'person'].includes(room.area) &&
    path !== '/pay/checkout' &&
    !isAcademyPath(path) &&
    !isLaunchCataloguePath(path) &&
    !isQuantPreviewPath(path);
  const guestRequest = (path === '/support/new' || path === '/support/chat') && !session && !restoreFailed;
  const barePublic = (room?.area === 'public' && Boolean(room.publicFrame)) || guestRequest;
  const frameKey = web3Frame ? 'web3' : !TRIAL ? (path === '/' ? '/home' : path) : barePublic ? 'public' : 'shell';
  const willRender = !needsSession || Boolean(session) || restoring;
  useWhenSet(room && willRender ? path : null, () => {
    if (!room) return;
    const quiet = (load: () => Promise<unknown>) => void load().catch(() => undefined);
    if (room.screen) preloadScreen(room.screen);
    else if (room.area === 'public') quiet(loadPublic);
    else if (room.area === 'web3') [loadWeb3Shell, loadProtocol].forEach(quiet);
    else if (room.area === 'person') quiet(preloadAccountRoutes);
    if (isMerchantArea(path)) quiet(preloadMerchantChrome);
  });
  const blocked = room && !isMerchantArea(path) ? blockedFeatureFor(path) : undefined;
  const ribbon = dev && hidden && !devFeatures && !isMerchantArea(path) ? <DevRibbon feature={hidden} /> : null;
  const fallback = <RoomLoading label={t('Opening room')} />;
  const framedFallback = (
    <Shell door={web3Frame ? (room?.door ?? 'Money') : room?.door} path={path}>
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
  else if (needsSession && !session && restoreFailed)
    body = (
      <div className="legacy-room">
        <Page title={room ? roomTitle(room, requestedLocale) : t('Sign in')}>
          <SessionRetryPanel retry={retryRestore} />
        </Page>
      </div>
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
  const shellDoor =
    room?.area === 'public' || room?.area === 'team' ? undefined : (room?.door ?? (room?.area === 'web3' ? 'Money' : undefined));
  const shellBody = openingHome ? (
    fallback
  ) : redirectTo ? null : restoring ? (
    fallback
  ) : arrival && restoreFailed ? (
    <SessionRetryPanel retry={retryRestore} />
  ) : room?.area === 'public' && !room.publicFrame && !guestRequest ? (
    <>
      {ribbon}
      <RoomBoundary key={path}>
        <Suspense fallback={fallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} framed />
        </Suspense>
      </RoomBoundary>
    </>
  ) : room?.area === 'team' ? (
    <>
      {ribbon}
      <Suspense fallback={fallback}>
        <TeamDesk href={teamHref} />
      </Suspense>
    </>
  ) : (
    <>
      {ribbon}
      <NotOfferedNote path={path} />
      {blocked?.waitsFor && <RoomBlocker feature={blocked} waitsFor={blocked.waitsFor} />}
      <RoomBoundary key={path}>{body}</RoomBoundary>
    </>
  );
  const trialContent = barePublic ? (
    path === '/findPwd' || path === '/confirm-email' ? (
      <>
        {ribbon}
        <SessionNotice />
        <Suspense fallback={framedFallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} />
        </Suspense>
      </>
    ) : (
      <div className="legacy-room">
        {ribbon}
        <SessionNotice />
        <Suspense fallback={framedFallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} />
        </Suspense>
      </div>
    )
  ) : web3Frame ? (
    <Suspense fallback={framedFallback}>
      <Web3Shell path={path}>
        <RoomBoundary key={path}>
          {ribbon}
          <Suspense fallback={fallback}>
            <ProtocolRoutes path={path} />
          </Suspense>
        </RoomBoundary>
      </Web3Shell>
    </Suspense>
  ) : (
    <Shell door={shellDoor} path={path}>
      {shellBody}
    </Shell>
  );
  const appContent = openingHome ? (
    framedFallback
  ) : redirectTo ? null : restoring ? (
    framedFallback
  ) : arrival && restoreFailed ? (
    <Shell door={room?.door} path={path}>
      <SessionRetryPanel retry={retryRestore} />
    </Shell>
  ) : room?.area === 'public' && !room.publicFrame && !guestRequest ? (
    <Shell door={undefined} path={path}>
      {ribbon}
      <RoomBoundary key={path}>
        <Suspense fallback={fallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} framed />
        </Suspense>
      </RoomBoundary>
    </Shell>
  ) : room?.area === 'public' || guestRequest ? (
    path === '/findPwd' || path === '/confirm-email' ? (
      <>
        {ribbon}
        <SessionNotice />
        <Suspense fallback={framedFallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} />
        </Suspense>
      </>
    ) : (
      <div className="legacy-room">
        {ribbon}
        <SessionNotice />
        <Suspense fallback={framedFallback}>
          <PublicRoutes path={path} search={search} SharedResult={SharedResultRoute} />
        </Suspense>
      </div>
    )
  ) : room?.area === 'team' ? (
    <Shell door={undefined} path={path}>
      {ribbon}
      <Suspense fallback={fallback}>
        <TeamDesk href={teamHref} />
      </Suspense>
    </Shell>
  ) : web3Frame ? (
    <Suspense fallback={framedFallback}>
      <Web3Shell path={path}>
        <RoomBoundary key={path}>
          {ribbon}
          <Suspense fallback={fallback}>
            <ProtocolRoutes path={path} />
          </Suspense>
        </RoomBoundary>
      </Web3Shell>
    </Suspense>
  ) : (
    <Shell door={room?.door ?? (room?.area === 'web3' ? 'Money' : undefined)} path={path}>
      {ribbon}
      <NotOfferedNote path={path} />
      {blocked?.waitsFor && <RoomBlocker feature={blocked} waitsFor={blocked.waitsFor} />}
      <RoomBoundary key={path}>{body}</RoomBoundary>
    </Shell>
  );
  const content = TRIAL ? trialContent : appContent;
  const coveredByModal = wayIn ? true : undefined;
  return (
    <>
      <div onClick={followLink} aria-hidden={coveredByModal} inert={coveredByModal}>
        <ApplyView />
        <AccountViewSync />
        {betaEnabled ? (
          <Suspense fallback={null}>
            <BetaAccessSync />
          </Suspense>
        ) : null}
        <RoomBoundary key={`${frameKey}:${visits}`}>{content}</RoomBoundary>
        {TRIAL ? <Box /> : null}
      </div>
      {wayIn ? (
        <div onClick={followLink}>
          <Suspense fallback={null}>
            <WayInSheet way={wayIn} />
          </Suspense>
        </div>
      ) : null}
    </>
  );
}
