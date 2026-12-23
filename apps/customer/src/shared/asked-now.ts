/**
 * What a person asked for can take a moment to open: its fees, its prices or its part of the app are read first. Until it opens it is
 * theirs to drop, and they do that with Escape, by going on typing, by opening ⌘K or by asking for something else. So a window opens only
 * for what they did last, and never while they are busy with something else.
 */
interface Asked {
  readonly onDropped: (() => void) | undefined;
  readonly fields: string | undefined;
}
let newest: Asked | null = null;

const typed = ({ target }: Event) => {
  if (newest?.fields && target instanceof Element && target.closest(newest.fields)) return;
  movedOn();
};

const escaped = (event: KeyboardEvent) => {
  if (event.key === 'Escape') movedOn();
};

/** The person went on with something else, so what they asked for before doesn't open any more. */
export function movedOn(): void {
  const dropped = newest;
  newest = null;
  window.removeEventListener('input', typed, true);
  window.removeEventListener('keydown', escaped, true);
  dropped?.onDropped?.();
}

/**
 * The person asks for something now. What it gives back says whether they still wait for it.
 * `fields`: where typing goes on with what they asked for, such as a price in the ticket that was just filled.
 */
export function askedNow(onDropped?: () => void, fields?: string): () => boolean {
  movedOn();
  const mine: Asked = { onDropped, fields };
  newest = mine;
  window.addEventListener('input', typed, true);
  window.addEventListener('keydown', escaped, true);
  return () => newest === mine;
}
