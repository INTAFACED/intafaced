import { lazy, Suspense, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DESK_PATHS } from '../app/desk-paths';
import { signOut } from '../features/session/page-session';
import type { Visit } from './base/house';
import { openSize } from './base/size';
import './base/fonts.css';
import './boot.css';
import { openPlug } from './live';
import type { MarketId, Plug } from './plug';
import Desk from './ui/desk';

const TRADE = '/trade/futures';
/** The sizes the owner picked the desk at: on his laptop, and on his wide monitor. */
const FIRST = { sharp: 0.76, plain: 0.84 };
/** The market this address asks for, in the same words as the front of today: both open the same one. */
function asked(): Visit {
  const market = DESK_PATHS.has(location.pathname) ? new URLSearchParams(location.search).get('symbol') : null;
  return { room: 'desk', ...(market ? { market } : {}) };
}
/** The address follows the desk. It stays one step of the browser's back, and whatever else it says stays in it. */
function follow(market: MarketId): void {
  const url = new URL(location.href);
  url.pathname = TRADE;
  url.searchParams.set('symbol', market);
  history.replaceState(null, '', url);
}

/**
 * Every figure of the plug in plain words, at `/home?plain`: the browser walk reads there what no room shows yet, such as what the
 * money did. Nothing leads a person to it, and it leaves with the Money room.
 */
const Plain = lazy(() => import('./testing/Bare').then(({ Bare }) => ({ default: Bare })));
const plain = () => new URLSearchParams(location.search).has('plain');

/** The door hears it and takes this front away. */
const leaveAccount = () => void signOut();

/** Signing in is still a page of today's front: the door lets a visitor through to it, and it leads back to this address. */
const toSignIn = () => location.assign(`/login?${new URLSearchParams({ redirect: location.pathname + location.search + location.hash })}`);

/** The desk in the finish the owner picked. It is the only room so far, so it isn't told how to leave and answers in its own cards. */
function Front({ plug }: { plug: Plug }) {
  const [at, stand] = useState(asked);
  const here = useMemo(
    () => (to: Visit) => {
      if (to.market) follow(to.market);
      stand(to);
    },
    [],
  );
  return <Desk plug={plug} version={1} bolder at={at} here={here} out={leaveAccount} enter={toSignIn} />;
}

/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  const { plug, stop } = openPlug();
  // before the first draw, so that nothing jumps
  const letGo = openSize('desk', FIRST);
  const root = createRoot(element);
  root.render(
    plain() ? (
      <Suspense>
        <Plain plug={plug} />
      </Suspense>
    ) : (
      <Front plug={plug} />
    ),
  );
  return () => {
    root.unmount();
    letGo();
    stop();
  };
}
