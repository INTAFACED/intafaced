import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './base/fonts.css';
import './boot.css';
import { createApiClient } from '../shared/api';
import { FromMail } from './enter/from-mail';
import { LetterPage } from './enter/letter';
import { Waiting } from './enter/waiting';
import { Whole } from './enter/whole';
import { openVeil } from './base/veil';
import { begin, comeAlong, Front, takeDown } from './front';
import { openPlug } from './live';
import { takeGuestLetter } from './live/door/guest-letter';
import { takeMailLink } from './live/door/mail-links';

/** For somebody the old front serves who signed in at the door here. */
export { pastTheDoor } from './places';

/**
 * Every figure of the plug in plain words, at `/home?plain`: the browser walk reads there what no room shows yet, such as what the
 * money did. Nothing leads a person to it, and it leaves once the walk reads the Money room.
 */
const Plain = lazy(() => import('./testing/Bare').then(({ Bare }) => ({ default: Bare })));
const plain = () => new URLSearchParams(location.search).has('plain');

function emptyPage() {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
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

/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  const root = emptyPage();
  const leave = (to: string): void => history.replaceState(null, '', to),
    link = takeMailLink(location, leave, createApiClient),
    letter = link ? null : takeGuestLetter(location, leave, createApiClient);
  if (link || letter) {
    root.render(link ? <FromMail link={link} /> : <LetterPage mine={letter!} />);
    return () => root.unmount();
  }
  begin();
  const { plug, door, stop } = openPlug();
  const wants = plug.person?.settings;
  const unveil = openVeil({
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
        <Front plug={plug} door={door} />
      </Whole>
    ),
  );
  return () => {
    root.unmount();
    unveil();
    takeDown();
    stop();
  };
}
