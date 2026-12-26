/**
 * The desk of the recorded hour goes away into the sign that brings it back: a picture of the desk as it stood draws together towards the lower left,
 * and Home, with what came of the decision, is already there below it. What counts its own time begins once the last edge has gone (`way`).
 */
import { way } from '../base/way';
import './fold.css';

const MS = 420,
  /** It rests for a moment, so that the eye sees which desk it is that goes. */
  REST = 60;
interface Shot {
  readonly ready: Promise<void>;
  readonly finished: Promise<void>;
  skipTransition(): void;
}
type Shoots = Document & { startViewTransition?: (change: () => void) => Shot };

/** False: nothing was called, and the page changes at once. */
export function fold(change: () => void): boolean {
  const doc = document as Shoots,
    root = document.documentElement;
  if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible')
    return false;
  way.runs = true;
  root.classList.add('folds');
  let changed = false;
  const once = (): void => {
      if (changed) return;
      changed = true;
      change();
    },
    over = (): void => {
      way.runs = false;
      root.classList.remove('folds');
      window.removeEventListener('keydown', skip, true);
      edge.remove();
    };
  const edge = document.createElement('i');
  edge.className = 'foldEdge';
  let shot: Shot;
  const skip = (): void => shot.skipTransition();
  try {
    shot = doc.startViewTransition(once);
  } catch {
    once();
    over();
    return true;
  }
  window.addEventListener('keydown', skip, true);
  void shot.ready.then(
    () => {
      const sign = document.querySelector('.glass .door')?.getBoundingClientRect(),
        zoom = Number(root.style.zoom) || 1,
        to = sign?.width ? sign : { x: 14, y: innerHeight - 80, width: 58, height: 66 },
        [w, h] = [innerWidth, innerHeight],
        /** The upper right goes first, so what stands there gives way before the corner it all goes to. */
        shape = (x: number, y: number, right: number, bottom: number, round: number): string =>
          `inset(${y}px ${w - right}px ${h - bottom}px ${x}px round ${round}px)`,
        how: KeyframeAnimationOptions = { duration: MS - REST, delay: REST, easing: 'cubic-bezier(.45,0,.65,.35)', fill: 'both' };
      root.animate(
        [
          { clipPath: shape(0, 0, w, h, 0), opacity: 1 },
          { opacity: 1, offset: 0.72 },
          { clipPath: shape(to.x, to.y, to.x + to.width, to.y + to.height, 8), opacity: 0 },
        ],
        { ...how, pseudoElement: '::view-transition-old(root)' },
      );
      edge.style.zoom = String(1 / zoom);
      document.body.append(edge);
      edge.animate(
        [
          { left: '0px', top: '0px', width: `${w}px`, height: `${h}px`, borderRadius: '0px', opacity: 0.9 },
          { left: `${to.x}px`, top: `${to.y}px`, width: `${to.width}px`, height: `${to.height}px`, borderRadius: '8px', opacity: 0.35 },
        ],
        how,
      );
    },
    () => undefined,
  );
  void shot.finished.then(over, () => {
    once();
    over();
  });
  return true;
}
