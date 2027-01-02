import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './base/fonts.css';
import './boot.css';
import { hasReadyPublic, PUBLIC_URLS } from '../shared/ahead';
import { createApiClient } from '../shared/api';
import { catchTillLink } from './get-paid/came-with.ts';
import { Waiting } from './enter/waiting';
import { Whole } from './enter/whole';
import { askNow } from './base/ask-ahead';
import { isApple } from './base/keys';
import { openVeil } from './base/veil';
import { askFirstChart, askFirstHome, begin, comeAlong, Front } from './front';
import { openPlug } from './live';
import { takeByMail } from './live/door/by-mail';
import { catchPayLink } from './live/pay/link';
import { attachRewindBelief } from './live/rewind-belief';
import { followChoice, speakChosen } from './speech/app/follow';
import { lang } from './speech/lang';

/**
 * Whoever chose Spanish or Indonesian, or chose nothing in a browser that speaks it, gets it with the first picture. It is asked for with the app's own files. Only the drawing waits for it, never this file: the other
 * one needs parts of this one and would wait for it in turn. Should it not come, the app stands in English, and English waits for nothing.
 */
const spoken = lang() !== 'en' ? speakChosen() : null;
const onceSpoken = (draw: () => void): void => (spoken ? void spoken.then(draw) : draw());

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

/** Only somebody who comes by a link in a mail sees one of these. */
const ByMail = lazy(() => import('./enter/by-mail').then((one) => ({ default: one.ByMail })));

/** The door calls it while it still asks who this is, so that the page this address opens is there when the answer is. It draws nothing. */
export { comeAlong };

/** The manual at its own address, for anybody. */
export const openManual = (): Promise<void> => import('./manual/alone').then((page) => page.openAlone());

/** Whether everything works, and what protects people here, each at its own address, for anybody. */
export const openOpenPage = (): Promise<void> => import('./open').then((page) => page.openPage());

/** What stands there while nobody answers who this is. `askNow`: without waiting for the next time. What it returns takes it away. */
export function standBy(askNow: () => void): () => void {
  const root = emptyPage();
  let over = false;
  onceSpoken(() => over || root.render(<Waiting askNow={askNow} />));
  return () => {
    over = true;
    root.unmount();
  };
}

/** Draws the app in the page and starts its reads. `visitor`: the server hasn't answered yet, and nobody was ever signed in here. */
export function open(visitor = false): void {
  const root = emptyPage();
  catchPayLink();
  catchTillLink(location.href);
  document.documentElement.toggleAttribute('data-bars', !isApple());
  // The colour of what is selected is worked out for every element, so the sheets say it only once there is a selection (`ui/glass/glass.css`).
  addEventListener('selectstart', () => document.documentElement.toggleAttribute('data-selects', true), { capture: true, once: true });
  const leave = (to: string): void => history.replaceState(null, '', to),
    from = takeByMail(location, leave);
  if (from) {
    onceSpoken(() =>
      root.render(
        <Whole>
          <Suspense>
            <ByMail from={from} leave={leave} api={createApiClient} />
          </Suspense>
        </Whole>,
      ),
    );
    return;
  }
  begin();
  const { plug, door } = openPlug(visitor);
  if (!plain()) {
    askNow(plug.markets, true);
    askNow(plug.quotes, true);
    askFirstChart(plug);
    askFirstHome(plug);
  }
  attachRewindBelief(plug);
  const wants = plug.person?.settings;
  openVeil({
    read: () => {
      const now = wants?.read();
      return !!now && 'value' in now && now.value.hideAmounts === true;
    },
    watch: (tell) => wants?.watch(tell) ?? (() => undefined),
  });
  // Another language draws the page anew. What is underneath, such as an order on its way, goes on.
  let drawn = 0;
  const draw = (): void =>
    root.render(
      plain() ? (
        <Suspense>
          <Plain plug={plug} />
        </Suspense>
      ) : (
        <Whole key={drawn++}>
          <Front plug={plug} door={door} />
        </Whole>
      ),
    );
  const publicReady = !plain() && PUBLIC_URLS.every((url) => hasReadyPublic(url));
  const onceReady = (go: () => void): void => {
    if (!publicReady || !plug.markets || !plug.quotes) return go();
    const ready = () => plug.markets.read().is !== 'loading' && plug.quotes.read().is !== 'loading';
    if (ready()) return go();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      offMarkets();
      offQuotes();
      go();
    };
    const offMarkets = plug.markets.watch(() => ready() && finish());
    const offQuotes = plug.quotes.watch(() => ready() && finish());
    // Both JSON bodies are already in RAM; allow one frame to settle into live stores so Frame 1 renders live prices directly.
    const cap = setTimeout(finish, 16);
  };
  onceSpoken(() => onceReady(draw));
  followChoice(draw);
}
