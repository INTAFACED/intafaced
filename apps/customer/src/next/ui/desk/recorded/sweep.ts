/**
 * The way from now into the recorded hour and back. Both desks stand on the same places, so nothing moves but one fine line: it runs from the newest
 * price to the left, and behind it every price is the recorded one. The way back is the same picture backwards. The compositor does all of it.
 */
export const IN_MS = 460;
const OUT_MS = 320,
  EASE = 'cubic-bezier(.22,.78,.18,1)';
export const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface Sweep {
  /** Goes on to where it is wanted now, also in the middle of the way. */
  to(open: boolean): void;
  end(): void;
}
/** `outer` is cut at the line, and `inner` stays where it is while `outer` moves. */
export function sweep(outer: HTMLElement, inner: HTMLElement, open: boolean, done: (open: boolean) => void): Sweep {
  const timing: KeyframeAnimationOptions = { duration: IN_MS, easing: EASE, fill: 'both' },
    all = [
      outer.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], timing),
      inner.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], timing),
    ];
  let going = open,
    over = false;
  const run = (): void => {
      for (const a of all) {
        a.updatePlaybackRate(going ? 1 : -IN_MS / OUT_MS);
        a.play();
      }
    },
    end = (): void => {
      if (over) return;
      over = true;
      for (const a of all) a.cancel();
    };
  if (!open) for (const a of all) a.currentTime = IN_MS;
  all[0]!.onfinish = () => {
    if (over) return;
    const was = going;
    // The page changes first, and only then are the two put back: no picture in between shows the wrong one.
    done(was);
    end();
  };
  run();
  return {
    to(next) {
      if (next === going || over) return;
      going = next;
      run();
    },
    end,
  };
}

const areaOf = (c: HTMLCanvasElement): number => c.clientWidth * c.clientHeight;
/** Until its charts are drawn, or as long as anybody would wait. `main`: the largest of them has to be there, and not just any. */
export function drawn(at: HTMLElement, wait = 700, main = false): Promise<void> {
  const from = performance.now();
  return new Promise((ready) => {
    let frames = 0;
    const look = (): void => {
      const sheets = [...at.querySelectorAll<HTMLCanvasElement & { candles?: unknown }>('.box:not([hidden]) canvas')],
        here = sheets.filter((c) => c.candles && c.width > 0),
        most = Math.max(0, ...sheets.map(areaOf)),
        stands = main ? here.some((c) => areaOf(c) === most) : here.length > 0;
      if ((++frames > 2 && stands) || performance.now() - from > wait) return ready();
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
