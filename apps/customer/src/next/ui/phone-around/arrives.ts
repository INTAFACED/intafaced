/**
 * The end: the glass goes away and what they looked at is their own Markets, with today's prices. The real page stands there already, behind the picture and in
 * its final place. Each part of it only sets out from where the same part stood in the picture, so the eye keeps it, and nothing is laid out again.
 */
export interface Way {
  readonly page: HTMLElement;
  readonly dock: HTMLElement | null;
}
/** The real Markets as soon as they can be read, or null. `unusual`: with that order chosen. */
export function arrives(root: HTMLElement | null, unusual: boolean): Way | null {
  const page = root?.querySelector<HTMLElement>('.ph .markets');
  if (!page?.querySelector('.list .ln-row, .list .why, .list p')) return null;
  if (unusual && page.querySelector('.filter .lens')?.getAttribute('data-on') === 'busy') return null;
  return { page, dock: root!.querySelector<HTMLElement>('.ph .dock') };
}
/** What stands for what: a part of the picture, and the same part of the page. */
const PAIRS = [
  ['.lead-in', '.lead-in'],
  ['.breadth', '.breadth'],
  ['.tile', '.tile'],
  ['.filter', '.filter .lens'],
  ['.groups', '.groups'],
  ['.by-times .pa-row', '.list .ln-row'],
] as const;
const MS = 520,
  EASE = 'cubic-bezier(.22,.84,.24,1)';

export function shows(
  { page, dock }: Way,
  { host, glass, stage, calm }: { host: HTMLElement; glass: HTMLElement; stage: HTMLElement | null; calm: boolean },
  over: () => void,
): void {
  if (!host.animate) return over();
  if (calm || !stage) {
    glass.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 120 : 180, easing: 'ease-out', fill: 'forwards' });
    host.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 160 : 340, easing: 'ease-out', fill: 'forwards' });
    setTimeout(over, calm ? 160 : 340);
    return;
  }
  // Every place is read before the first part moves.
  const goes: { el: HTMLElement; frames: Keyframe[] }[] = [];
  for (const [from, to] of PAIRS) {
    const was = [...stage.querySelectorAll<HTMLElement>(from)],
      is = [...page.querySelectorAll<HTMLElement>(to)].slice(0, was.length);
    is.forEach((el, i) => {
      const [a, b] = [was[i]!.getBoundingClientRect(), el.getBoundingClientRect()];
      if (!a.height || !b.height || b.top > innerHeight) return;
      const by = a.width / b.width;
      goes.push({
        el,
        frames: [
          { transformOrigin: '0 0', transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${by})` },
          { transformOrigin: '0 0', transform: 'none' },
        ],
      });
    });
  }
  for (const { el, frames } of goes) el.animate(frames, { duration: MS, easing: EASE });
  dock?.animate(
    [
      { opacity: 0, translate: '0 28px' },
      { opacity: 0, translate: '0 28px', offset: 0.15 },
      { opacity: 1, translate: '0 0' },
    ],
    {
      duration: MS,
      easing: EASE,
    },
  );
  host.classList.add('goes');
  host.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease-in-out', fill: 'forwards' });
  setTimeout(over, MS);
}
