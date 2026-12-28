/**
 * The end: their desk takes the place of the film and grows until it is the whole page. There is one desk, the real and running one, and it already stands
 * in its final layout behind the window. It is only drawn smaller, cut to the place of the film, and let go. Nothing in it is laid out again on the way, so it
 * is the graphics chip alone that moves it, on any screen.
 */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
const FIRM = 9.6;
const spring = (u: number): number => 1 - (1 + FIRM * u) * Math.exp(-FIRM * u);
/** Something heavy that is let go: it sets out without a jerk and lands without a bounce. */
export const EASE = `linear(${Array.from({ length: 41 }, (_, i) => (spring(i / 40) / spring(1)).toFixed(4)).join(',')})`;
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How the desk has to be drawn to fill `at`, in the desk's own pixels: they are `size` of the window's. */
export function fitted(at: Place, W: number, H: number, size: number, round: number): { transform: string; clipPath: string } {
  const by = Math.max(at.w / W, at.h / H),
    x = at.x + at.w / 2 - (by * W) / 2,
    y = at.y + at.h / 2 - (by * H) / 2,
    // what of it lies outside of that place, before it is drawn smaller
    side = Math.max(0, (W - at.w / by) / 2),
    top = Math.max(0, (H - at.h / by) / 2),
    n = (v: number): string => (v / size).toFixed(3) + 'px';
  return {
    transform: `translate(${n(x)},${n(y)}) scale(${by.toFixed(6)})`,
    clipPath: `inset(${n(top)} ${n(side)} round ${n(round / by)})`,
  };
}
const HALF = '.box:not([hidden]) > .boxHost > .pending';
export const deskHere = (): HTMLElement | null => {
  const all = [...document.querySelectorAll<HTMLElement>('.summit')].find((one) => one.getClientRects().length);
  return all && all.querySelector('.box') && !all.querySelector(HALF) ? all : null;
};
/** The desk as soon as it is whole, or null after so long: then whatever stands there is seen as it is. */
export function deskComes(within = 6_000): Promise<HTMLElement | null> {
  const end = performance.now() + within;
  return new Promise((go) => {
    const look = (): void => {
      const desk = deskHere();
      if (desk || performance.now() > end) go(desk);
      else setTimeout(look, 50);
    };
    look();
  });
}

/** `at`: the place it comes out of, in points of the window. Fulfilled once the desk stands and nothing of this is left on it. */
export async function grows(desk: HTMLElement, at: Place, round: number): Promise<void> {
  const size = Number(document.documentElement.style.zoom) || 1,
    small = fitted(at, innerWidth, innerHeight, size, round),
    way = Math.max(at.x, at.y, innerWidth - at.x - at.w, innerHeight - at.y - at.h),
    was = desk.style.zIndex;
  desk.style.zIndex = '95';
  desk.style.transformOrigin = '0 0';
  const all = calm()
    ? [desk.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' })]
    : [
        desk.animate({ opacity: [0, 1] }, { duration: 170, easing: 'ease-out' }),
        desk.animate(
          { transform: [small.transform, 'translate(0px,0px) scale(1)'], clipPath: [small.clipPath, 'inset(0px 0px round 0px)'] },
          // It is seen for a moment before it goes, so the eye knows what grows.
          { duration: Math.min(820, 660 + way * 0.1), delay: 90, easing: EASE, fill: 'backwards' },
        ),
      ];
  const over = new AbortController();
  addEventListener('resize', () => all.forEach((one) => one.finish()), { signal: over.signal });
  await Promise.allSettled(all.map((one) => one.finished));
  over.abort();
  desk.style.zIndex = was;
  desk.style.removeProperty('transform-origin');
}
