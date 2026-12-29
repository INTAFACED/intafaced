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
const EASE = `linear(${Array.from({ length: 41 }, (_, i) => (spring(i / 40) / spring(1)).toFixed(4)).join(',')})`;
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How the desk has to be drawn to fill `at`, in the desk's own pixels: they are `size` of the window's. */
export function fitted(at: Place, W: number, H: number, size: number, round: number): { transform: string; clipPath: string } {
  const by = Math.max(at.w / W, at.h / H),
    x = at.x + at.w / 2 - (by * W) / 2,
    // Its bar at the top is always seen, as in the films.
    y = at.y,
    // what of it lies outside of that place, before it is drawn smaller
    side = Math.max(0, (W - at.w / by) / 2),
    under = Math.max(0, H - at.h / by),
    n = (v: number): string => (v / size).toFixed(3) + 'px';
  return {
    transform: `translate(${n(x)},${n(y)}) scale(${by.toFixed(6)})`,
    clipPath: `inset(0px ${n(side)} ${n(under)} ${n(side)} round ${n(round / by)})`,
  };
}
const HALF = '.box:not([hidden]) > .boxHost > .pending';
const deskAsItIs = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('.summit')].find((one) => one.getClientRects().length) ?? null;
export const deskHere = (): HTMLElement | null => {
  const all = deskAsItIs();
  return all && all.querySelector('.box') && !all.querySelector(HALF) ? all : null;
};
/** The desk as soon as it is whole, or after so long as it is, with whatever is still on its way to it. Null: there is none at all. */
export function deskComes(within = 1_850): Promise<HTMLElement | null> {
  const end = performance.now() + within;
  return new Promise((go) => {
    const look = (): void => {
      const desk = deskHere();
      if (desk) go(desk);
      else if (performance.now() >= end) go(deskAsItIs());
      else setTimeout(look, 50);
    };
    look();
  });
}

/** One that is still fading is gone before it stands again. */
let fades: Animation | null = null;
/**
 * The living desk in the window, where a film was. It is only shown there: whatever is done to it, its own search line does. What this returns takes it away,
 * slowly where another picture stands under it by then.
 */
export function stands(desk: HTMLElement, at: () => Place, round: () => number): (slowly?: boolean) => void {
  fades?.finish();
  const style = desk.style,
    lie = (): void => {
      const place = at(),
        size = Number(document.documentElement.style.zoom) || 1,
        { transform, clipPath } = fitted(place, innerWidth, innerHeight, size, round());
      Object.assign(style, { zIndex: '95', transformOrigin: '0 0', transform, clipPath });
      // What opens beside the desk stays inside the window as well.
      style.setProperty('--beside', `${((innerWidth - place.x - place.w) / size).toFixed(1)}px`);
    };
  lie();
  desk.classList.add('in-around');
  if (!calm()) desk.animate({ opacity: [0, 1] }, { duration: 260, easing: 'ease-out' });
  addEventListener('resize', lie);
  const goes = (): void => {
    removeEventListener('resize', lie);
    desk.classList.remove('in-around');
    for (const one of ['z-index', 'transform-origin', 'transform', 'clip-path', '--beside']) style.removeProperty(one);
  };
  return (slowly = false) => {
    if (!slowly || calm()) return goes();
    const fade = (fades = desk.animate({ opacity: [1, 0] }, { duration: 260, easing: 'ease-out' }));
    fade.onfinish = () => {
      fades = null;
      goes();
    };
  };
}

/** `at`: the place it comes out of, in points of the window. Fulfilled once the desk stands and nothing of this is left on it. `there`: it stands there already. */
export async function grows(desk: HTMLElement, at: Place, round: number, there = false): Promise<void> {
  const size = Number(document.documentElement.style.zoom) || 1,
    small = fitted(at, innerWidth, innerHeight, size, round),
    way = Math.max(at.x, at.y, innerWidth - at.x - at.w, innerHeight - at.y - at.h),
    was = desk.style.zIndex;
  desk.style.zIndex = '95';
  desk.style.transformOrigin = '0 0';
  const all = calm()
    ? [desk.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' })]
    : [
        ...(there ? [] : [desk.animate({ opacity: [0, 1] }, { duration: 170, easing: 'ease-out' })]),
        desk.animate(
          { transform: [small.transform, 'translate(0px,0px) scale(1)'], clipPath: [small.clipPath, 'inset(0px 0px 0px 0px round 0px)'] },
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
