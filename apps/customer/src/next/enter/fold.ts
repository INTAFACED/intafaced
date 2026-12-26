/**
 * The desk of the recorded hour goes away into the sign that brings it back: a picture of the desk as it stood draws together towards the lower left,
 * and Home, with what came of the decision, is already there below it. Nothing in the picture moves, only its edge does, and the compositor moves it:
 * however long Home takes to be built for the first time, the edge never stutters. What counts its own time begins once it has gone (`way`).
 */
import { sizeAhead, type First } from '../base/size';
import { way } from '../base/way';
import './fold.css';

const MS = 420,
  /** It rests for a moment, so that the eye sees which desk it is that goes. */
  REST = 60,
  /** What Home shows below it. The desk stays until that is there, and never longer than this. */
  THERE = '.glass :is(.rp-done-grid, .rp-race-grid)',
  MOST = 900;
interface Shot {
  readonly ready: Promise<void>;
  readonly finished: Promise<void>;
  skipTransition(): void;
}
type Shoots = Document & { startViewTransition?: (change: () => Promise<void>) => Shot };
const there = (): Promise<void> => {
  const from = performance.now();
  return new Promise((ready) => {
    const look = (): void => {
      if (document.querySelector(THERE) || performance.now() - from > MOST) ready();
      else setTimeout(look, 16);
    };
    look();
  });
};

/** `home`: the size Home opens at. False: nothing was called, and the page changes at once. */
export function fold(change: () => void, home: First): boolean {
  const doc = document as Shoots,
    root = document.documentElement,
    desk = document.querySelector<HTMLElement>('.otherTime');
  if (!desk || !doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible')
    return false;
  let changed = false;
  const once = (): void => {
      if (changed) return;
      changed = true;
      change();
      // Its picture is taken: it is itself again before anybody comes back to it.
      desk.style.removeProperty('view-transition-name');
      sized();
    },
    skip = (): void => shot.skipTransition(),
    over = (): void => {
      way.runs = false;
      root.classList.remove('folds');
      window.removeEventListener('keydown', skip, true);
      once();
    };
  way.runs = true;
  root.classList.add('folds');
  desk.style.setProperty('view-transition-name', 'desk-goes');
  const sized = sizeAhead(desk, 'home', home);
  const shot = doc.startViewTransition(() => {
    once();
    return there();
  });
  window.addEventListener('keydown', skip, true);
  shot.ready.then(
    () => {
      const sign = document.querySelector('.glass .door')?.getBoundingClientRect(),
        x = 1 - (sign?.width ? sign.right : 72) / innerWidth,
        y = (sign?.width ? sign.top : innerHeight - 80) / innerHeight,
        how: KeyframeAnimationOptions = { duration: MS - REST, delay: REST, easing: 'cubic-bezier(.45,0,.65,.35)', fill: 'both' },
        /** The picture goes the other way at the same time, so it stands still. */
        to = (k: 1 | -1): string => `translate(${-k * x * 100}%, ${k * y * 100}%)`;
      root.animate([{ transform: 'none' }, { transform: to(1) }], { ...how, pseudoElement: '::view-transition-group(desk-goes)' });
      root.animate([{ transform: 'none' }, { transform: to(-1) }], { ...how, pseudoElement: '::view-transition-old(desk-goes)' });
      root.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], {
        ...how,
        pseudoElement: '::view-transition-image-pair(desk-goes)',
      });
    },
    () => undefined,
  );
  shot.finished.then(over, over);
  return true;
}
