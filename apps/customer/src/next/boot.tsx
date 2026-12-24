import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './base/fonts.css';
import './boot.css';
import { begin, Front, takeDown } from './front';
import { openPlug } from './live';

/**
 * Every figure of the plug in plain words, at `/home?plain`: the browser walk reads there what no room shows yet, such as what the
 * money did. Nothing leads a person to it, and it leaves once the walk reads the Money room.
 */
const Plain = lazy(() => import('./testing/Bare').then(({ Bare }) => ({ default: Bare })));
const plain = () => new URLSearchParams(location.search).has('plain');

/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  begin();
  const { plug, stop } = openPlug();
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
    takeDown();
    stop();
  };
}
