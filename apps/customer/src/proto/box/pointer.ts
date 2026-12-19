const LIST = '#bx-list';
const ROW = `${LIST} .bx-row`;
const STEP = 18;
const MOST_PLACES = 48;
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn']);

type Place = { x: number; y: number };

let last: (Place & { list: Element | null }) | null = { x: -1, y: -1, list: null };
let lit: HTMLElement | null = null;
let moved = false;

export const pointerMoved = () => moved;

const rowOf = (el: EventTarget | null): HTMLElement | null => (el instanceof Element ? el.closest<HTMLElement>(ROW) : null);

function fade(row: HTMLElement) {
  delete row.dataset.pointed;
  if (row.getAttribute('aria-selected') === 'true') return;
  void row.offsetWidth;
  row.dataset.pointed = 'left';
}

export function restPointer() {
  moved = false;
  lit = null;
  if (typeof document === 'undefined') return;
  for (const row of document.querySelectorAll<HTMLElement>('[data-pointed]')) delete row.dataset.pointed;
}

function placesBetween(from: Place, to: Place): Place[] {
  const [across, down] = [to.x - from.x, to.y - from.y];
  const steps = Math.min(MOST_PLACES, Math.ceil(Math.hypot(across, down) / STEP));
  const places: Place[] = [];
  for (let step = 1; step < steps; step += 1) places.push({ x: from.x + (across / steps) * step, y: from.y + (down / steps) * step });
  return places;
}

function onMove(e: PointerEvent) {
  const list = e.target instanceof Element ? e.target.closest(LIST) : null;
  const here = { x: Math.floor(e.clientX), y: Math.floor(e.clientY), list };
  const before = last;
  last = here;
  moved = before !== null && (before.x !== here.x || before.y !== here.y);
  if (!moved || !before || e.pointerType === 'touch') return;

  const now = rowOf(e.target);
  const was = lit?.isConnected ? lit : null;
  if (list && before.list === list) {
    const crossed = new Set(placesBetween(before, here).map((p) => rowOf(document.elementFromPoint(p.x, p.y))));
    for (const row of crossed) if (row && row !== now && row !== was) fade(row);
  }
  if (was && was !== now) fade(was);
  if (now) now.dataset.pointed = 'on';
  lit = now;
}

const faded = (e: Event) => {
  if (e.target instanceof HTMLElement && e.target.dataset.pointed === 'left') delete e.target.dataset.pointed;
};

export function watchPointer() {
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerout', (e) => {
    if (e.relatedTarget !== null || !lit) return;
    const row = lit;
    lit = null;
    fade(row);
  });
  window.addEventListener('keydown', (e) => void (MODIFIERS.has(e.key) || restPointer()), true);
  window.addEventListener(
    'scroll',
    (e) => {
      if (e.target instanceof Node && e.target.contains(document.querySelector(LIST))) restPointer();
    },
    { capture: true, passive: true },
  );
  window.addEventListener('blur', () => {
    restPointer();
    last = null;
  });
  window.addEventListener('animationend', faded, true);
  window.addEventListener('animationcancel', faded, true);
}
