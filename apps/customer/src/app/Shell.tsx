import { CommandSource } from '../shared/command-values';
import { Suspense, useState, type ComponentProps, type ReactNode } from 'react';
import { HideBalancesProvider, ToastProvider, TooltipProvider, useToast } from '@intafaced/ui/lit';
import { BrandBar, Key, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import { useSession } from '../features/session/session';
import { lazyPart, STAY_ON_PAGE } from '../shared/lazy-room';
import { usePreferences } from '../shared/preferences';
import { useBannerOffset } from '../shared/banner-offset';
import type { Door } from './navigation';
import { findRoom, roomTitle, safeReturnTo } from './navigation';
import { shellCopy } from './shell-copy';
import { AccountButton } from './TopBar';
import { TopSearch, useHeldSearch } from './TopSearch';
import { SessionNotice } from './SessionNotice';
import { currentReturnLocation, navigate } from './location';
import { DESK_PATH } from './way-in';
import { publicAuthContext, publicAuthHref } from '../features/public/auth-context';
import { APP_LINKS, appTab } from './app-links';
import { LazyBell } from './LazyBell';
import { ProductFrame } from './products/ProductFrame';
import { useProduct } from '../shared/product';
import { openSearch } from '../shared/search-entry';
import { deskFrame } from './products/desk/desk-frame';
import { desktopFrame } from './products/desktop/desktop-frame';
import { phoneFrame } from './products/phone/phone-frame';
import { PracticeMark } from '../shared/PracticeMark';

const AlertPopups = lazyPart(
  () => import('../features/notifications/screen/AlertPopups').then((m) => ({ default: m.AlertPopups })),
  STAY_ON_PAGE,
);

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

function useSignOut() {
  const { logout, retryLogout } = useSession();
  const [logoutNote, setLogoutNote] = useState<'not-confirmed' | null>(null);
  const afterSignOut = (from: string) => (result: { ok: boolean }) => {
    setLogoutNote(result.ok ? null : 'not-confirmed');
    if (result.ok && currentReturnLocation() === from) navigate('/', true);
  };
  return {
    logoutNote,
    signOut: () => void logout().then(afterSignOut(currentReturnLocation())),
    retrySignOut: () => void retryLogout().then(afterSignOut(currentReturnLocation())),
  };
}

/** Counts who left: at a sign-out, and when another person or sub-account takes over. A guest who signs in leaves nobody behind. */
function useLeavings(owner: string | null): number {
  const [seen, setSeen] = useState({ owner, left: 0 });
  if (seen.owner === owner) return seen.left;
  const left = seen.owner === null ? seen.left : seen.left + 1;
  setSeen({ owner, left });
  return left;
}

function ShellSearch(props: ComponentProps<typeof TopSearch>) {
  const { t } = shellCopy.useCopy();
  const toast = useToast();
  return (
    <TopSearch
      {...props}
      onLoadFailed={() =>
        toast.add({
          title: t('Search could not open'),
          description: t('The page behind it has not changed. Try again, or reload the page.'),
        })
      }
    />
  );
}

type ShellProps = { door?: Door; path: string; children: ReactNode };

/**
 * The page and its frame are made anew when somebody leaves, so nothing they read or typed stays for the next one. Not when a
 * guest signs in: the sign-in page still has to go on to the next page. What a sign-out has to say outlives the frame.
 */
export function Shell(props: ShellProps) {
  const { session } = useSession();
  const left = useLeavings(session ? `${session.userId}:${session.subAccountId ?? ''}` : null);
  const signOut = useSignOut();
  return <Frame key={left} {...props} {...signOut} />;
}

function Frame({ door, path, children, logoutNote, signOut, retrySignOut }: ShellProps & ReturnType<typeof useSignOut>) {
  const { t } = shellCopy.useCopy();
  const { hideBalances } = usePreferences();
  const { session, restoring } = useSession();
  const product = useProduct();
  const onPhone = useAppProduct() === 'phone';
  const held = useHeldSearch();
  useBannerOffset();
  const tab = appTab(door, path, product === 'desktop');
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
      {logoutNote === 'not-confirmed' && !session && (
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
  const guest =
    session || restoring
      ? undefined
      : { desk: DESK_PATH, signIn, signUp: publicAuthHref(publicAuthContext(location.pathname, location.search), '/register') };
  const labels = {
    nav: t('Main navigation'),
    signIn: t('Sign in'),
    signUp: t('Sign up'),
    desk: t('Open the desk'),
  };
  const tabs = { tab: desk ? ('trade' as const) : tab, links: APP_LINKS, label: t('Main') };
  const workspace = room?.screen === 'charts';
  const brand = (
    <a className="tb-brand" href={APP_LINKS.home} aria-label={t('Go to Home')}>
      <BrandBar />
    </a>
  );
  // Every page says it, because side lists and searches show balances and orders too. A signed-in phone's bar has no brand.
  const markBesideBell = session !== null && product === 'phone';
  const app = {
    brand: markBesideBell ? (
      brand
    ) : (
      <>
        {brand}
        <PracticeMark />
      </>
    ),
    bell: session ? (
      <>
        {markBesideBell ? <PracticeMark /> : null}
        <LazyBell path={path} />
      </>
    ) : null,
    account: session ? <AccountButton avatar onSignOut={signOut} /> : null,
    guest,
    labels,
    workspace,
    tiles: drawsDeskTiles(path),
  };
  const frame = {
    desk: () =>
      deskFrame({
        path,
        onSignOut: signOut,
        tabs: onPhone ? tabs : undefined,
        search: onPhone ? null : <ShellSearch held={held} desk words={t('Search markets and screens')} />,
      }),
    desktop: () =>
      desktopFrame({
        ...app,
        tab,
        links: APP_LINKS,
        widgets: guest ? undefined : () => openSearch(''),
        search: <ShellSearch held={held} words={t('Search markets and screens')} />,
      }),
    phone: () =>
      phoneFrame({
        ...app,
        tabs,
        back,
        fallbackTitle: guest ? undefined : phoneTitle,
        search: <ShellSearch held={held} words={t('Search')} />,
      }),
  }[product];
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <ToastProvider closeLabel={t('Dismiss')}>
          {session ? (
            <Suspense fallback={null}>
              <AlertPopups />
            </Suspense>
          ) : null}
          {desk && onPhone ? <ShellSearch held={held} desk keyless /> : null}
          <ProductFrame skip={t('Skip to content')} parts={frame()}>
            {body}
          </ProductFrame>
        </ToastProvider>
      </TooltipProvider>
    </HideBalancesProvider>
  );
}
