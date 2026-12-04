/**
 * Draws what waits behind a placeholder once it comes near the screen, or when the page is next idle, kept in step with a
 * room (garden/no-effect-in-product): while `waiting`, an IntersectionObserver watches `place` a screen ahead
 * (`rootMargin` 100%), and the placeholder joins a queue drawn one per idle moment, so whatever is below the fold is
 * still drawn soon without a scroll. `draw` runs once, the first of the two. With no IntersectionObserver in the browser
 * it runs at once. Knows no screen.
 */
import { useEffect, useRef } from 'react';

const later: Array<() => void> = [];
let draining = false;

function drawLater(draw: () => void): () => void {
  later.push(draw);
  if (!draining) {
    draining = true;
    drainNext();
  }
  return () => {
    const at = later.indexOf(draw);
    if (at >= 0) later.splice(at, 1);
  };
}

function drainNext() {
  const go = () => {
    const draw = later.shift();
    if (!draw) {
      draining = false;
      return;
    }
    draw();
    drainNext();
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 1_500 });
  else setTimeout(go, 250);
}

export function useWhenNear(place: Element | null, waiting: boolean, draw: () => void): void {
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    if (!waiting || !place) return;
    if (typeof IntersectionObserver === 'undefined') return void latest.current();
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      latest.current();
    };
    const watch = new IntersectionObserver((seen) => (seen.some((entry) => entry.isIntersecting) ? once() : undefined), {
      rootMargin: '100% 0px',
    });
    watch.observe(place);
    const stop = drawLater(once);
    return () => {
      watch.disconnect();
      stop();
    };
  }, [place, waiting]);
}
