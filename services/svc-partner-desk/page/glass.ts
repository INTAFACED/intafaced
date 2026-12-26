/** The app's own liquid and its panes, without React: the shortest way from `pool.tsx` to a page that stands alone. */
import { TINT } from 'made:look';
import { startLiquid, type Liquid } from 'app:glass/liquid.ts';
const canvas = document.querySelector<HTMLCanvasElement>('canvas.pool')!,
  phone = matchMedia('(max-width: 1080px)');
let liquid: Liquid | null = null,
  until = 0;
const read = (): void => {
  if (!liquid) return;
  const here = new Set<unknown>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-pane]')) {
    const b = el.getBoundingClientRect();
    if (!b.width || phone.matches) continue;
    here.add(el);
    const was = liquid.panes.get(el),
      on = Number(getComputedStyle(el).getPropertyValue('--on') || 1);
    if (!was || was.x !== b.x || was.y !== b.y || was.w !== b.width || was.h !== b.height || was.on !== on) {
      liquid.panes.set(el, { x: b.x, y: b.y, w: b.width, h: b.height, r: 10, dark: 0.36, tint: [0, 0, 0, 0], lift: 20, edge: 17, on });
      liquid.touch();
    }
  }
  for (const el of liquid.panes.keys())
    if (!here.has(el)) {
      liquid.panes.delete(el);
      liquid.touch();
    }
};
const stir = (ms = 900): void => {
  until = Math.max(until, performance.now() + ms);
  liquid?.wake();
};
(window as never as { __panes: () => void }).__panes = () => {
  read();
  stir();
};
let last = 0;
startLiquid(canvas, {
  begin(l) {
    liquid = l;
    l.calm = 0;
    l.tone(TINT as never);
    const seed = new URLSearchParams(location.search).get('t');
    if (seed) l.seed = Number(seed);
    l.measure = () => {
      const n = performance.now(),
        moves = n < until;
      if (n - last > (moves ? 33 : 400)) {
        last = n;
        read();
      }
      return moves;
    };
    document.addEventListener('scroll', () => l.rest(260), { capture: true, passive: true });
    const sizes = new ResizeObserver(() => {
        read();
        stir(500);
      }),
      watch = () => {
        for (const el of document.querySelectorAll('[data-pane]')) sizes.observe(el);
      };
    new MutationObserver(watch).observe(document.querySelector('#app')!, { childList: true, subtree: true });
    watch();
    stir();
  },
  gone() {
    liquid = null;
  },
  fail() {
    canvas.classList.add('bare');
  },
});
