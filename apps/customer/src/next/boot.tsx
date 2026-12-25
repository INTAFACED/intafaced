import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './base/fonts.css';
import './boot.css';
import { stopped } from '../app/stopped';
import { Waiting } from './enter/waiting';
import { Whole } from './enter/whole';
import { openVeil } from './base/veil';
import { begin, comeAlong, Front } from './front';
import { openPlug } from './live';
import { takeMailAddress } from './live/mail-address';
import { attachRewindBelief } from './live/rewind-belief';

/**
 * Every figure of the plug in plain words, at `/home?plain`: the browser walk reads there what no room shows yet, such as what the
 * money did. Nothing leads a person to it, and it leaves once the walk reads the Money room.
 */
const Plain = lazy(() => import('./testing/Bare').then(({ Bare }) => ({ default: Bare })));
const plain = () => new URLSearchParams(location.search).has('plain');

function emptyPage() {
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  return createRoot(element);
}

/** The door calls it while it still asks who this is, so that the page this address opens is there when the answer is. It draws nothing. */
export { comeAlong };

/** What stands there while nobody answers who this is. `askNow`: without waiting for the next time. What it returns takes it away. */
export function standBy(askNow: () => void): () => void {
  const root = emptyPage();
  root.render(<Waiting askNow={askNow} />);
  return () => root.unmount();
}

/** Draws the app in the page and starts its reads. */
export function open(): void {
  const root = emptyPage();
  // Strip the link before its page loads. These pages start neither the plug nor the recorder.
  const leave = (to: string): void => history.replaceState(null, '', to),
    address = takeMailAddress(location, leave);
  if (address) {
    root.render(
      <main className="waiting" role="status">
        Opening…
      </main>,
    );
    void import('./enter/mail-entry').then(({ mailPage }) => root.render(mailPage(address, leave))).catch(stopped);
    return;
  }
  begin();
  const { plug } = openPlug();
  attachRewindBelief(plug);
  const wants = plug.person?.settings;
  openVeil({
    read: () => {
      const now = wants?.read();
      return !!now && 'value' in now && now.value.hideAmounts === true;
    },
    watch: (tell) => wants?.watch(tell) ?? (() => undefined),
  });
  root.render(
    plain() ? (
      <Suspense>
        <Plain plug={plug} />
      </Suspense>
    ) : (
      <Whole>
        <Front plug={plug} />
      </Whole>
    ),
  );
}
