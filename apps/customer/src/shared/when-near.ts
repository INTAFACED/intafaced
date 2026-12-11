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
