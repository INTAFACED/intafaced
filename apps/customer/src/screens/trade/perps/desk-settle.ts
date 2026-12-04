/**
 * How the desk's panels move when they are moved or resized, as the redesign's do: the layout changes at once, then each
 * panel that changed place or size settles into it from where it was, over the kit's 100ms on its long curve (--if-dur-100,
 * --if-ease-long: 0 under reduced motion, and then nothing plays). The browser's animation API plays it, measured once
 * before and once after the change, never a script per frame. Called on release only: while a border is held its panels
 * follow the pointer, so they have nowhere to settle from.
 */

/** Where each panel's place is on the screen, by its panel's id. */
export type PanelPlaces = ReadonlyMap<string, DOMRect>;

const slots = (room: HTMLElement | null) => [...(room?.querySelectorAll<HTMLElement>('.pd-slot[data-panel]') ?? [])];

/** Each panel's place in `room` now. */
export function measurePanels(room: HTMLElement | null): PanelPlaces {
  return new Map(slots(room).map((slot) => [slot.dataset.panel!, slot.getBoundingClientRect()]));
}

/** The settle's duration in milliseconds (the build may write the token in seconds) and its curve, from the room's tokens; 0 under reduced motion. */
export function settleTiming(room: HTMLElement): { duration: number; easing: string } {
  const style = getComputedStyle(room);
  const written = style.getPropertyValue('--if-dur-100').trim();
  const length = Number.parseFloat(written) || 0;
  const duration = written.endsWith('ms') ? length : length * 1000;
  return { duration, easing: style.getPropertyValue('--if-ease-long').trim() || 'linear' };
}

/** Plays each panel in `room` from its place in `before` to where it is now. */
export function settlePanels(room: HTMLElement | null, before: PanelPlaces): void {
  if (!room || before.size === 0) return;
  const { duration, easing } = settleTiming(room);
  if (duration <= 0) return;
  const moved = slots(room).flatMap((slot) => {
    const from = before.get(slot.dataset.panel!);
    const to = slot.getBoundingClientRect();
    if (!from || to.width <= 0 || to.height <= 0) return [];
    const same =
      Math.abs(from.x - to.x) < 0.5 &&
      Math.abs(from.y - to.y) < 0.5 &&
      Math.abs(from.width - to.width) < 0.5 &&
      Math.abs(from.height - to.height) < 0.5;
    return same ? [] : [{ slot, from, to }];
  });
  if (moved.length === 0) return;
  room.dataset.settling = '';
  const runs = moved.map(({ slot, from, to }) => {
    const start = `matrix(${from.width / to.width}, 0, 0, ${from.height / to.height}, ${from.x - to.x}, ${from.y - to.y})`;
    return slot.animate(
      [
        { transformOrigin: '0 0', transform: start },
        { transformOrigin: '0 0', transform: 'none' },
      ],
      {
        duration,
        easing,
      },
    );
  });
  void Promise.allSettled(runs.map((run) => run.finished)).then(() => {
    delete room.dataset.settling;
  });
}

/**
 * The part of a panel's place a dragged panel would take, in the window's pixels: the whole of it to swap, or the half
 * against the side it would dock to (start and end follow the writing direction).
 */
export function dropBox(
  place: { x: number; y: number; width: number; height: number },
  to: 'swap' | 'start' | 'end' | 'top' | 'bottom',
  rtl: boolean,
): { x: number; y: number; w: number; h: number } {
  const { x, y, width: w, height: h } = place;
  const firstHalf = (to === 'start') !== rtl;
  if (to === 'start' || to === 'end') return { x: firstHalf ? x : x + w / 2, y, w: w / 2, h };
  if (to === 'top') return { x, y, w, h: h / 2 };
  if (to === 'bottom') return { x, y: y + h / 2, w, h: h / 2 };
  return { x, y, w, h };
}
