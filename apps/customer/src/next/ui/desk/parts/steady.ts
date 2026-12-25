/**
 * Whether a row has stood in its place long enough for a hand to mean it. A position that closes takes its row away, and the next one
 * slides under the pointer: a press at that moment was aimed at the other one. While the pointer is over the table each row's place is
 * looked at five times a second, scrolling apart.
 */
const SETTLES = 800;
const AWAY = 10_000;
const places = new WeakMap<Element, Map<string, { y: number; since: number }>>();
const yOf = (row: Element): number => row.getBoundingClientRect().top + (row.closest('.scroll')?.scrollTop ?? 0);

export function watchRows(panel: HTMLElement): () => void {
  let frame = 0,
    watching = false;
  const seen = new Map<string, { y: number; since: number }>();
  places.set(panel, seen);
  const look = (since: number) => {
    for (const row of panel.querySelectorAll<HTMLElement>('tr[data-market]')) {
      const y = yOf(row),
        was = seen.get(row.dataset.market!);
      if (!was || Math.abs(was.y - y) > 4) seen.set(row.dataset.market!, { y, since });
    }
  };
  const schedule = () => {
    if (!watching || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (watching) look(performance.now());
    });
  };
  const mutations = new MutationObserver(schedule);
  const resizes = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  // From elsewhere, how it stands now is what the hand aims at. After a window that lay over the table the hand never moved: what stood
  // there before still counts, so a row that slid meanwhile has only just come.
  let left = -Infinity;
  const enter = () => {
    watching = true;
    const now = performance.now(),
      fresh = now - left > AWAY;
    if (fresh) seen.clear();
    look(fresh ? -Infinity : now);
    mutations.observe(panel, { childList: true, subtree: true });
    resizes?.observe(panel);
  };
  const leave = () => {
    watching = false;
    cancelAnimationFrame(frame);
    frame = 0;
    mutations.disconnect();
    resizes?.disconnect();
    left = performance.now();
  };
  panel.addEventListener('pointerenter', enter);
  panel.addEventListener('pointerleave', leave);
  return () => {
    leave();
    places.delete(panel);
    panel.removeEventListener('pointerenter', enter);
    panel.removeEventListener('pointerleave', leave);
  };
}
export function steady(button: Element): boolean {
  const row = button.closest<HTMLElement>('tr[data-market]'),
    panel = button.closest('.ledger'),
    was = panel && row && places.get(panel)?.get(row.dataset.market!);
  // Nobody looked, as with a finger that touches at once: nothing moved under it that we know of.
  if (!panel || !row || !places.get(panel)?.size) return true;
  return !!was && Math.abs(was.y - yOf(row)) <= 4 && performance.now() - was.since > SETTLES;
}
