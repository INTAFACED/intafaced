export const OBSCURES_ATTRIBUTE = 'data-obscures';
export const OBSCURED_TOP_VAR = '--a11y-obscured-top';
export const OBSCURED_BOTTOM_VAR = '--a11y-obscured-bottom';

export interface Bar {
  readonly edge: string | null;
  readonly height: number;
  readonly reach?: number;
}

const size = (n: number | undefined): number => (n !== undefined && Number.isFinite(n) && n > 0 ? n : 0);

export function obscuredInsets(bars: Iterable<Bar>): { top: number; bottom: number } {
  const edges = { top: { reach: 0, stacked: 0 }, bottom: { reach: 0, stacked: 0 } };
  for (const bar of bars) {
    if (bar.edge !== 'top' && bar.edge !== 'bottom') continue;
    if (size(bar.height) === 0) continue;
    const at = edges[bar.edge];
    if (bar.reach === undefined) at.stacked += size(bar.height);
    else at.reach = Math.max(at.reach, size(bar.reach));
  }
  return { top: edges.top.reach + edges.top.stacked, bottom: edges.bottom.reach + edges.bottom.stacked };
}

function measureBar(el: HTMLElement): Bar {
  const edge = el.getAttribute(OBSCURES_ATTRIBUTE);
  const box = el.getBoundingClientRect();
  if (getComputedStyle(el).position !== 'fixed') return { edge, height: box.height };
  const reach = edge === 'bottom' ? window.innerHeight - box.top : box.bottom;
  return { edge, height: box.height, reach };
}

export const FOCUS_CLEARANCE = 8;

export function focusScroll(
  box: { top: number; bottom: number },
  { topEdge, bottomEdge }: { topEdge: number; bottomEdge: number },
  clearance = FOCUS_CLEARANCE,
): number {
  const spare = bottomEdge - topEdge - (box.bottom - box.top);
  const gap = spare >= 0 ? Math.min(clearance, spare / 2) : clearance;
  if (box.top < topEdge + gap) return box.top - topEdge - gap;
  if (box.bottom > bottomEdge - gap) return Math.min(box.bottom - bottomEdge + gap, box.top - topEdge - gap);
  return 0;
}

export function focusIsVisible(el: { matches(selectors: string): boolean }): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

export function trackObscuringBars(root: HTMLElement = document.documentElement): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};

  let bars: HTMLElement[] = [];
  let last = '';
  const measure = (): void => {
    const { top, bottom } = obscuredInsets(bars.map(measureBar));
    const next = `${top}|${bottom}`;
    if (next === last) return;
    last = next;
    root.style.setProperty(OBSCURED_TOP_VAR, `${top}px`);
    root.style.setProperty(OBSCURED_BOTTOM_VAR, `${bottom}px`);
  };

  const resize = new ResizeObserver(measure);
  const observeBars = (): void => {
    resize.disconnect();
    bars = Array.from(root.querySelectorAll<HTMLElement>(`[${OBSCURES_ATTRIBUTE}]`));
    for (const el of bars) resize.observe(el);
    measure();
  };
  const touchesBar = (node: Node): boolean =>
    node instanceof Element && (node.hasAttribute(OBSCURES_ATTRIBUTE) || node.querySelector(`[${OBSCURES_ATTRIBUTE}]`) !== null);
  const mutations = new MutationObserver((records) => {
    const relevant = records.some(
      (record) => record.type === 'attributes' || [...record.addedNodes].some(touchesBar) || [...record.removedNodes].some(touchesBar),
    );
    if (relevant) observeBars();
  });
  mutations.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: [OBSCURES_ATTRIBUTE] });
  window.addEventListener('resize', measure);
  observeBars();

  // External: Browsers do not use scroll-padding when keyboard focus moves to a control already inside the viewport.
  const clearFocus = (event: FocusEvent): void => {
    const el = event.target;
    if (!(el instanceof Element) || bars.length === 0 || el.closest(`[${OBSCURES_ATTRIBUTE}]`)) return;
    if (!focusIsVisible(el)) return;
    // A target Tab never reaches (tabindex -1: a room's main, a heading) is focused by code, which chose its own scroll.
    if (el.getAttribute('tabindex') === '-1') return;
    let topEdge = 0;
    let bottomEdge = window.innerHeight;
    for (const bar of bars) {
      const r = bar.getBoundingClientRect();
      if (r.height <= 0) continue;
      const edge = bar.getAttribute(OBSCURES_ATTRIBUTE);
      if (edge === 'top') topEdge = Math.max(topEdge, r.bottom);
      else if (edge === 'bottom') bottomEdge = Math.min(bottomEdge, r.top);
    }
    const dy = focusScroll(el.getBoundingClientRect(), { topEdge, bottomEdge });
    if (dy !== 0) window.scrollBy({ top: dy, behavior: 'instant' });
  };
  root.ownerDocument.addEventListener('focusin', clearFocus);

  return () => {
    root.ownerDocument.removeEventListener('focusin', clearFocus);
    window.removeEventListener('resize', measure);
    mutations.disconnect();
    resize.disconnect();
    root.style.removeProperty(OBSCURED_TOP_VAR);
    root.style.removeProperty(OBSCURED_BOTTOM_VAR);
  };
}
