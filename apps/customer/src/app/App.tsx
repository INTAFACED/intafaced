import { Component, Suspense, type MouseEvent, type ReactNode } from 'react';
import { lazyRoom, retryFailedRooms } from '../shared/lazy-room';
import { Page, EmptyState, Button } from '../shared/ui';
import { RoomLoading } from './RoomLoading';
import { deskPairLabel, findRoom, resolveAlias, roomTitle, type Room } from './navigation';
import { useLocation, navigate } from './location';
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
import { useBetaAccess } from './BetaAccess';
import { LegacyRoom, preloadAccountRoutes, type LegacyArea } from './LegacyRoom';
import { matchPath } from './path-match';
import { preloadScreen, screens } from './screens';
import { shellCopy } from './shell-copy';
import { waitsForCopy, type WaitsFor } from './waits-for-copy';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { SessionNotice } from './SessionNotice';
import { inExchangeFrame, rememberShellRoute } from '../features/protocol/shell-state';
import { TeamDesk, teamConsoleHref } from './TeamDesk';
import { SessionRetryPanel, SignInPanel } from './SignInPanel';
import { askForBank } from './ask-for-bank';
import { DESK_PATH, openWayIn, useWayIn, useWayInVisits } from './way-in';
import { publicAuthContext } from '../features/public/auth-context';
import { matchMoreRoute } from '../features/more/more-room-routes';

// Rooms outside the customer doors load on demand, so a first visit to Home does not download them.
const loadPublic = () => import('../features/public/PublicRoutes').then((m) => ({ default: m.PublicRoutes }));
const loadProtocol = () => import('../features/protocol/ProtocolRoutes').then((m) => ({ default: m.ProtocolRoutes }));
const loadWeb3Shell = () => import('./Web3Shell').then((m) => ({ default: m.Web3Shell }));
const PublicRoutes = lazyRoom(loadPublic);
// A backtest result shared by link (AL-report-03) loads only when one is opened.
const SharedResultRoute = lazyRoom(() => import('../features/quant/SharedResultRoute'));
const WayInSheet = lazyRoom(() => import('../features/public/way-in/WayInSheet'));
const ProtocolRoutes = lazyRoom(loadProtocol);
const Web3Shell = lazyRoom(loadWeb3Shell);
const DevFeatures = lazyRoom(() => import('./DevFeatures').then((m) => ({ default: m.DevFeatures })));
// The Volt kit (intafaced issue 9302): every building block in the chosen look, for the owner's one approval. It opens only
// at `/kit`, which no room or menu links to.
const VoltKit = lazyRoom(() => import('./kit/VoltKit'));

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

/** Dev builds only: says why a hidden screen is open, above it. */
function DevRibbon({ feature }: { feature: Feature }) {
  const { t } = shellCopy.useCopy();
  return (
    <div className="dev-ribbon" role="note">
      {t('Hidden from customers: {reason}', { reason: feature.reason })}
    </div>
  );
}

/** Pages that are themselves part of signing in with a password: their "Sign in" goes back to the sign-in page. */
const SIGN_IN_PAGES = new Set([
  '/login',
  '/findPwd',
  '/completePasswordReset',
  '/cannot-sign-in',
  '/recover-account',
  '/freeze/confirm',
  '/appeal',
]);

function RoomBlocker({ feature, waitsFor }: { feature: Feature; waitsFor: WaitsFor }) {
  const { t } = shellCopy.useCopy();
  const reasons = waitsForCopy.useCopy();
  return (
    <p className="room-blocker" role="note" data-room-blocker={feature.id}>
      {t('Waits for: {reason}', { reason: reasons.t(waitsFor) })}
    </p>
  );
}

// Learn is the Academy's public index (intafaced issue 14391): it opens signed out too.
const isAcademyPath = (path: string) => path === '/academy' || path.startsWith('/academy/') || path === '/learn';
// The launch catalogue and a launch's page open signed out too (J-more-catalogue-11): they read only published events.
// Eligibility and basis inside them still ask the visitor to sign in. The issuer forms under /launch stay private.
// The Algo dev Preview rooms open signed out too (J-algo-dev-15 #1): TEST sample data only; an engine action asks to sign in.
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
  const current = useLocation();
  const path = current.split('?')[0] ?? '/';
  const search = current.slice(path.length);
  const room = findRoom(path);
  // A Web3 room in its own frame; the venue account is drawn in the Exchange frame, under Money (intafaced issue 14801).
  const web3Frame = room?.area === 'web3' && !inExchangeFrame(path);
  const { api, session, restoring, restoreFailed, retryRestore } = useSession();
  // The beta's build reads what the account can use and draws the menus again when it changes (beta-volt.ts).
  useBetaAccess();
  const dev = isDevBuild();
  const devFeatures = dev && path === '/dev/features';
  const voltKit = !room && path === '/kit';
  const hidden = hiddenFeatureFor(path, search);
  const wayIn = useWayIn();
  const visits = useWayInVisits();
  // The first screen is the live desk, and sign-up is a sheet over it: `/` and
  // `/register` open the desk for a visitor, `/register` with the sheet. Signed in, both are Home.
  const arrival = path === '/' || path === '/register';
  useWhenSet(path === '/register' && !restoring && !session ? search : null, (query) => {
    const { invite, hasReturn, destination } = publicAuthContext(path, query);
    const email = new URLSearchParams(query).get('email')?.slice(0, 320);
    openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });
  });
  // One redirect rule per render, in this order: an alias row, the two arrival pages, then (beta build only) a room the beta keeps
  // off, to the nearest room it shows.
  const redirectTo = room?.alias
    ? resolveAlias(room, path, search)
    : arrival && !restoring
      ? session
        ? '/home'
        : DESK_PATH
      : betaAddressRedirect(path);
  useCustomerRoomArrival(path, devFeatures || !room || !['public', 'team', 'web3'].includes(room.area), Boolean(redirectTo));
  const teamHref = room?.area === 'team' ? teamConsoleHref(current, import.meta.env.VITE_TEAM_URL, import.meta.env.DEV) : undefined;
  useWhenSet(redirectTo ?? null, (to) => navigate(to + location.hash, true));
  // The Exchange | Web3 switch returns to the last route of each shell. Public pages and the team desk belong to neither.
  useWhenSet(room && !redirectTo && !['public', 'team'].includes(room.area) ? path : null, rememberShellRoute);
  const pair = deskPairLabel(path);
  // Each desk market gets its own tab title ("ETH/USDT · Spot"), so several desk tabs can be told apart.
  // A coin page is named after its coin ("BTC price"), so several coin tabs can be told apart.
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
    // A link to another place in the same page is the browser's job (it scrolls to the anchor). A link to
    // another route with a `#` stays inside the app: a full reload would re-run the boot refresh and flash the loading state.
    if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
    event.preventDefault();
    // "Sign in" opens the sheet over the page. The sign-in page itself, for a password, is the sheet's own "Use a password".
    const visitor = !session && !restoring;
    if (visitor && (url.pathname === '/register' || (url.pathname === '/login' && !SIGN_IN_PAGES.has(path)))) {
      const { invite, hasReturn, destination } = publicAuthContext(url.pathname, url.search);
      return openWayIn({ step: 'start', invite, returnTo: hasReturn ? destination : undefined });
    }
    // A trading room's "Verify" asks only for the trading checks' name and country, never the Verification room.
    if (session && url.pathname === '/verification' && room?.area === 'trade') return openWayIn({ step: 'checks' });
    if (session && url.pathname === '/verification' && /^\/bank(\/|$)/.test(path)) void askForBank(api);
    navigate(url.pathname + url.search + url.hash);
  }
  // The Academy opens for a visitor with no account too (J-academy-01): its signed-out view reads only published content.
  const needsSession =
    room &&
    ['home', 'money', 'pay', 'more', 'person'].includes(room.area) &&
    path !== '/pay/checkout' &&
    !isAcademyPath(path) &&
    !isLaunchCataloguePath(path) &&
    !isQuantPreviewPath(path);
  // Someone signed out who opens a new support request gets the same form with an email field (SP-tickets-01), and live chat
  // as a guest (SP-chat-01), in the public frame, once the boot refresh says there is no session.
  const guestRequest = (path === '/support/new' || path === '/support/chat') && !session && !restoreFailed;
  // Start downloading the room's code before it can render: a signed-in room waits for the boot refresh, and the
  // Web3 frame and its rooms are two chunks that would otherwise load one after the other. A signed-out visitor to
  // a private room only sees "Sign in", so nothing is fetched for it.
  const willRender = !needsSession || Boolean(session) || restoring;
  useWhenSet(room && willRender ? path : null, () => {
    if (!room) return;
    const quiet = (load: () => Promise<unknown>) => void load().catch(() => undefined);
    if (room.screen) preloadScreen(room.screen);
    else if (room.area === 'public') quiet(loadPublic);
    else if (web3Frame) [loadWeb3Shell, loadProtocol].forEach(quiet);
    else if (room.area === 'web3') quiet(loadProtocol);
    else if (room.area === 'person') quiet(preloadAccountRoutes);
    if (isMerchantArea(path)) quiet(preloadMerchantChrome);
  });
  const blocked = room && !isMerchantArea(path) ? blockedFeatureFor(path) : undefined;
  const ribbon = dev && hidden && !devFeatures && !isMerchantArea(path) ? <DevRibbon feature={hidden} /> : null;
  const fallback = <RoomLoading label={t('Opening room')} />;
  // While a room's code loads, the bar is drawn already: no page opens on bare black. A Web3 room keeps the bare
  // fallback: the Exchange bar would put a second Exchange | Web3 switch on the page, whose Exchange link is this path.
  const framedFallback = web3Frame ? (
    fallback
  ) : (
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
  // The service did not answer: the cookie is untouched, so offer Retry instead of pretending the person is signed out.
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
      <div className="legacy-room">
        <Page title={t('Page not found')}>
          <EmptyState title={t('This address is not available')}>{t('Return to one of the customer tabs.')}</EmptyState>
        </Page>
      </div>
    );
  // No room renders until the boot refresh has answered (issue 8658): a room that opens signed in and signed out would
  // otherwise draw its signed-out view and run its reads as signed out, then swap. The rooms never read `restoring`.
  const content = redirectTo ? null : restoring ? (
    framedFallback
  ) : room?.area === 'public' && session && !room.publicFrame ? (
    // A signed-in person reading help, status, notices, fees or the developer pages keeps the app header.
    <Shell door={undefined} path={path}>
      {ribbon}
      {/* The public frame carries its own element base (shared/styles.css), so no older wrapper (issue 13990). */}
      <RoomBoundary key={path}>
        <Suspense fallback={fallback}>
          <PublicRoutes path={path} SharedResult={SharedResultRoute} framed />
        </Suspense>
      </RoomBoundary>
    </Shell>
  ) : room?.area === 'public' || guestRequest ? (
    <div className="legacy-room">
      {ribbon}
      <SessionNotice />
      <Suspense fallback={framedFallback}>
        <PublicRoutes path={path} SharedResult={SharedResultRoute} />
      </Suspense>
    </div>
  ) : room?.area === 'team' ? (
    // The app header stays so a founder who landed here can get back; the console itself is a separate deployment.
    <Shell door={undefined} path={path}>
      {ribbon}
      <TeamDesk href={teamHref} />
    </Shell>
  ) : web3Frame ? (
    // Web3 rooms have their own frame and stay out of customerRoomHref, so they are never a sign-in return target. The
    // frame, and the wallet connection in it, outlast a move between Web3 rooms; only the room inside remounts.
    <Suspense fallback={framedFallback}>
      <Web3Shell path={path}>
        <RoomBoundary key={path}>
          {ribbon}
          <ProtocolRoutes path={path} />
        </RoomBoundary>
      </Web3Shell>
    </Suspense>
  ) : (
    <Shell door={room?.door ?? (room?.area === 'web3' ? 'Money' : undefined)} path={path}>
      {ribbon}
      {blocked?.waitsFor && <RoomBlocker feature={blocked} waitsFor={blocked.waitsFor} />}
      <RoomBoundary key={path}>{body}</RoomBoundary>
    </Shell>
  );
  const coveredByModal = wayIn ? true : undefined;
  return (
    <>
      <div onClick={followLink} aria-hidden={coveredByModal}>
        <ApplyView />
        <AccountViewSync />
        <RoomBoundary key={`${web3Frame ? 'web3' : path}:${visits}`}>{content}</RoomBoundary>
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
