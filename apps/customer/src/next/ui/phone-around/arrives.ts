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
  ['.filter', '.filter .lens'],
  ['.groups', '.groups'],
  ['.by-times .pa-row', '.list .ln-row'],
] as const;
/** First the words of the picture go, then its glass, and what stands behind it sets out from the same places: so no two texts are ever seen crossing. */
const WORDS_MS = 90,
  GLASS_MS = 190,
  MOVES_MS = 420,
  MS = WORDS_MS + 30 + MOVES_MS,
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
  const moves = { duration: MOVES_MS, delay: MS - MOVES_MS, easing: EASE, fill: 'backwards' } as const,
    comes = [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }];
  for (const { el, frames } of goes) el.animate(frames, moves);
  // What the picture had no room for, or drew in its own way, comes where it belongs while they make way for it.
  const moved = new Set(goes.map(({ el }) => el));
  for (const el of page.querySelectorAll<HTMLElement>('.tile, .list .ln-row'))
    if (!moved.has(el) && el.getBoundingClientRect().top < innerHeight) el.animate(comes, moves);
  dock?.animate(
    [
      { opacity: 0, translate: '0 28px' },
      { opacity: 1, translate: '0 0' },
    ],
    moves,
  );
  host.classList.add('goes');
  const goesOut = [{ opacity: 1 }, { opacity: 0 }];
  for (const el of host.querySelectorAll<HTMLElement>('.pa-top, .pa-tour'))
    el.animate(goesOut, { duration: WORDS_MS, easing: 'ease-out', fill: 'forwards' });
  host.animate(goesOut, { duration: GLASS_MS - WORDS_MS + 30, delay: WORDS_MS - 30, easing: 'ease-in-out', fill: 'forwards' });
  setTimeout(over, MS);
}
