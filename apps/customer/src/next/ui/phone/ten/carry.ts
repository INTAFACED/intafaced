/**
 * From one screen of the recorded trade to the next, the chart is what stays: it goes from where it stood to where it stands now, and what is new
 * comes up to it from below. The minutes only begin to run once it has arrived. Whoever wants less motion finds everything in its place at once.
 */
const MOVES = 280,
  EASE = 'cubic-bezier(.22,.78,.18,1)',
  calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
let from: number | null = null,
  until = 0;
const chart = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.tn-hour')].find((x) => x.offsetParent !== null);

/** Asked right before the next screen: where does it stand now? `other`: the chart of now, on a coin's page. */
export function carry(other?: HTMLElement): void {
  from = (other ?? chart())?.getBoundingClientRect().top ?? null;
}
/** The next screen stands on the same chart, so the page over it goes without moving. */
export const carries = (): boolean => from !== null;
/** Asked by the next screen before anybody sees it. */
export function land(room: HTMLElement): void {
  const was = from,
    now = room.querySelector<HTMLElement>('.tn-hour'),
    pane = now?.closest<HTMLElement>('.pane');
  from = null;
  if (was === null || !now || !pane || calm?.matches || typeof pane.animate !== 'function') return;
  const by = Math.max(-500, Math.min(500, was - now.getBoundingClientRect().top)),
    how = { duration: MOVES, easing: EASE };
  until = performance.now() + MOVES;
  pane.style.animation = 'none';
  pane.animate([{ transform: `translateY(${by.toFixed(1)}px)` }, { transform: 'none' }], how);
  for (const el of room.querySelectorAll<HTMLElement>('.pane, .rp-ph-top, .rp-ph-bar')) {
    if (el === pane) continue;
    el.style.animation = 'none';
    const from = el.classList.contains('rp-ph-top') ? 'none' : 'translateY(36px)';
    // `--on`: the glass under it, which the page draws by itself, comes along.
    el.animate(
      [
        { opacity: 0, transform: from, '--on': 0 },
        { opacity: 1, transform: 'none', '--on': 1 },
      ],
      how,
    );
  }
}
/** It is still on its way. */
export const carried = (now: number): boolean => now < until;
