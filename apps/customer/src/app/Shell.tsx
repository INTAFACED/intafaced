import { CommandSource } from '../shared/command-values';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { HideBalancesProvider, ToastProvider, TooltipProvider } from '@intafaced/ui/lit';
import { BrandBar, DesktopBar, Key, PhoneTopBar, TabBar } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import { useSession } from '../features/session/session';
import { usePreferences } from '../shared/preferences';
import { useBannerOffset } from '../shared/banner-offset';
import { useMediaQuery } from '../shared/outside';
import type { Door } from './navigation';
import { findRoom, roomTitle, safeReturnTo } from './navigation';
import { shellCopy } from './shell-copy';
import { AccountButton, MerchantBar } from './TopBar';
import { TopSearch as AppTopSearch, useHeldSearch, openTopSearch as openAppSearch } from './TopSearch';
import { TopSearch as BoxTopSearch, openTopSearch as openBoxSearch } from '../proto/box/TopSearch';
import { TRIAL } from '../proto/box/trial';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { SessionNotice } from './SessionNotice';
import { currentReturnLocation, navigate } from './location';
import { DESK_PATH } from './way-in';
import { APP_LINKS, appTab } from './app-links';
import { LazyBell } from './LazyBell';
import { ProductFrame, type FrameParts } from './products/ProductFrame';
import { useProduct } from '../shared/product';
import { deskFrame } from './products/desk/desk-frame';

const TopSearch = TRIAL ? BoxTopSearch : AppTopSearch;
const openTopSearch = TRIAL ? openBoxSearch : openAppSearch;

const AlertPopups = lazy(() => import('../features/notifications/screen/AlertPopups').then((m) => ({ default: m.AlertPopups })));

const PARENT_BACK = { home: 'Back to Home', money: 'Back to Money', account: 'Back to Account' } as const;

const SHORT_TITLE = { '/help': 'Help', '/helpdetail': 'Help', '/helplist': 'Help', '/status': 'Status', '/fees': 'Fees' } as const;
const UNTITLED = ['/home', '/coin/'];

function usePhoneTitle(path: string): string | undefined {
  const { t, requestedLocale } = shellCopy.useCopy();
  const pathname = path.split(/[?#]/)[0] ?? path;
  if (UNTITLED.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p))) return undefined;
  const short = Object.entries(SHORT_TITLE).find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  if (short) return t(short[1]);
  const room = findRoom(pathname);
  return room && room.area !== 'trade' ? roomTitle(room, requestedLocale) : undefined;
}

function drawsDeskTiles(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  return ['/home', '/more', '/notifications', '/money/activity'].some((room) => pathname === room || pathname.startsWith(room + '/'));
}

export function useSignOut() {
  const { logout, retryLogout } = useSession();
  const [logoutNote, setLogoutNote] = useState<'not-confirmed' | null>(null);
  const afterSignOut = (from: string) => (result: { ok: boolean }) => {
    if (!result.ok) setLogoutNote('not-confirmed');
    else if (currentReturnLocation() === from) navigate('/', true);
  };
  return {
    logoutNote,
    signOut: () => void logout().then(afterSignOut(currentReturnLocation())),
    retrySignOut: () => void retryLogout().then(afterSignOut(currentReturnLocation())),
  };
}

export function Shell({ door, path, children }: { door?: Door; path: string; children: ReactNode }) {
  const { t } = shellCopy.useCopy();
  const { hideBalances } = usePreferences();
  const { session, restoring } = useSession();
  const { logoutNote, signOut, retrySignOut } = useSignOut();
  const product = useProduct();
  const wide = useMediaQuery('(min-width: 1024px)');
  const held = useHeldSearch();
  useBannerOffset();
  const merchant = isMerchantArea(path);
  const tab = appTab(door, path);
  const phoneTitle = usePhoneTitle(path);
  const parent = tab === 'money' ? 'money' : tab === 'account' ? 'account' : 'home';
  const pathname = path.split(/[?#]/)[0] ?? path;
  const room = findRoom(pathname);
  const root = Object.values(APP_LINKS).includes(pathname) || (room?.alias ?? pathname) === '/trade';
  const back = root
    ? undefined
    : path.startsWith('/support/')
      ? { href: '/help', label: t('Back to Help') }
      : { href: APP_LINKS[parent], label: t(PARENT_BACK[parent]) };
  const desk = product === 'desk';
  const notice = desk ? 'ds' : 'tb';
  const body = (
    <>
      {logoutNote === 'not-confirmed' && (
        <p className={`${notice}-note`} role="status">
          {t('Not signed out yet. Reloading would sign you back in.')}{' '}
          <Key variant="grey" onClick={retrySignOut}>
            {t('Retry')}
          </Key>
        </p>
      )}
      <SessionNotice parts={notice} />
      <CommandSource.Provider value={held.setValues}>{children}</CommandSource.Provider>
    </>
  );
  const signIn = `/login?redirect=${encodeURIComponent(safeReturnTo(currentReturnLocation()))}`;
  const guest = session || restoring ? undefined : { desk: DESK_PATH, signIn, signUp: '/register' };
  const labels = {
    nav: t('Main navigation'),
    signIn: t('Sign in'),
    signUp: t('Sign up'),
    desk: t('Open the desk'),
  };
  const tabs = guest ? undefined : { tab: desk ? ('trade' as const) : tab, links: APP_LINKS, label: t('Main') };
  const workspace = room?.screen === 'charts';
  const brand = (
    <a className="tb-brand" href={guest ? guest.desk : APP_LINKS.home} aria-label={guest ? 'INTAFACED' : t('Go to Home')}>
      <BrandBar />
    </a>
  );
  const openWidgets = () => {
    held.setQuery('');
    held.setActive(0);
    openTopSearch();
  };
  const consumer = (): FrameParts => ({
    root: 'if-app',
    stage: {
      'data-system': 'app',
      className: workspace ? 'app-shell app-canvas app-workspace' : 'app-shell app-canvas',
      'data-palette': workspace ? undefined : 'titanium',
      tabIndex: -1,
    },
    top: (
      <>
        <DesktopBar
          tab={tab}
          brand={brand}
          links={APP_LINKS}
          widgets={guest ? undefined : openWidgets}
          search={wide ? <TopSearch held={held} words={t('Search markets and screens')} /> : null}
          bell={session && wide ? <LazyBell path={path} /> : null}
          account={session && wide ? <AccountButton avatar onSignOut={signOut} /> : null}
          guest={guest}
          labels={labels}
          workspace={workspace}
        />
        <PhoneTopBar
          fallbackTitle={guest ? undefined : phoneTitle}
          back={back}
          brand={brand}
          search={wide ? null : <TopSearch held={held} words={t('Search')} />}
          bell={session && !wide ? <LazyBell path={path} /> : null}
          account={session && !wide ? <AccountButton avatar onSignOut={signOut} /> : null}
          guest={guest}
          labels={labels}
          workspace={workspace}
        />
      </>
    ),
    main: 'app-main app-main--host',
    room: { className: 'app-room', 'data-panels': drawsDeskTiles(path) ? 'tiles' : undefined },
    foot: tabs ? <TabBar {...tabs} /> : null,
  });
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <ToastProvider closeLabel={t('Dismiss')}>
          {session ? (
            <Suspense fallback={null}>
              <AlertPopups />
            </Suspense>
          ) : null}
          {merchant ? (
            <div className="if-app pfo-app">
              <a href="#main" className="skip-link">
                {t('Skip to content')}
              </a>
              <MerchantBar path={path} onSignOut={signOut} />
              <main id="main" tabIndex={-1}>
                {body}
              </main>
            </div>
          ) : (
            <ProductFrame
              skip={t('Skip to content')}
              parts={desk ? deskFrame({ path, onSignOut: signOut, tabs: wide ? undefined : tabs }) : consumer()}
            >
              {body}
            </ProductFrame>
          )}
        </ToastProvider>
      </TooltipProvider>
    </HideBalancesProvider>
  );
}
