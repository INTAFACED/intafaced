import * as React from 'react';

const SLACK = 0.75;
const STEPS = [0.98, 0.985, 0.99, 0.995, 1];
const FAR = 100_000;

const pinned = (cell: Element | undefined) => {
  if (!cell) return false;
  const style = getComputedStyle(cell);
  return style.position === 'sticky' && (style.left !== 'auto' || style.right !== 'auto');
};

const watchColumns = (keys: string) => (scroller: HTMLElement | null) => {
  const table = scroller?.querySelector<HTMLTableElement>('.lt-table[data-view]');
  if (!scroller || !table || typeof IntersectionObserver === 'undefined') return;
  const heads = keys
    .split('\n')
    .map((key) => table.querySelector<HTMLElement>(`:scope > thead > tr > th[data-col-key="${CSS.escape(key)}"]`))
    .filter((head) => head !== null);
  const bodies = [...table.querySelectorAll(':scope > tbody')];
  const rows = () => bodies.flatMap((body) => [...body.children]).filter((row) => row.childElementCount === heads.length);
  const outside = new Set<Element>();
  let seen: IntersectionObserver | null = null;
  let margin = '';

  const mark = () => {
    const drawn = rows();
    const onward = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
    const scrolls = scroller.scrollWidth > scroller.clientWidth + 1;
    const box = scroller.getBoundingClientRect();
    const columns = heads.map((head, index) => {
      const at = head.getBoundingClientRect();
      const free = at.width > 0 && head.textContent.trim() !== '' && !pinned(head) && !pinned(drawn[0]?.children[index]);
      const cut = scrolls && free && head.dataset.align === 'end' && outside.has(head) && at.width <= scroller.clientWidth;
      return { head, start: at.left * onward, cut, seen: free && !cut && at.right > box.left && at.left < box.right };
    });
    const seen = columns.filter((c) => c.seen);
    const last = seen.length > 0 ? seen.reduce((a, b) => (b.start > a.start ? b : a)) : null;
    columns.forEach(({ head, cut }, index) => {
      head.toggleAttribute('data-cut', cut);
      head.toggleAttribute('data-more', head === last?.head && columns.some((c) => c.cut && c.start > last.start));
      for (const row of drawn) row.children[index]?.toggleAttribute('data-cut', cut);
    });
  };

  const watch = () => {
    const box = scroller.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const held = heads.filter(pinned).map((head) => head.getBoundingClientRect());
    const room = { left: 0, right: 0 };
    for (const at of held) room[at.left + at.width / 2 > middle ? 'right' : 'left'] += at.width;
    const free = heads.filter((head) => !pinned(head) && head.getBoundingClientRect().width > 0).map((head) => getComputedStyle(head));
    const past = (side: 'left' | 'right', paddings: readonly string[]) =>
      Math.floor(Math.min(...paddings.map((one) => Number.parseInt(one, 10) || 0), FAR) - room[side]);
    const right = past(
      'right',
      free.map((style) => style.paddingRight), // look-drift-allow: the observer's margins are physical sides in every reading direction
    );
    const left = past(
      'left',
      free.map((style) => style.paddingLeft), // look-drift-allow: the observer's margins are physical sides in every reading direction
    );
    const next = `${FAR}px ${right}px ${FAR}px ${left}px`;
    if (next === margin) return mark();
    margin = next;
    seen?.disconnect();
    seen = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio, boundingClientRect } of entries)
          if ((1 - intersectionRatio) * boundingClientRect.width > SLACK) outside.add(target);
          else outside.delete(target);
        mark();
      },
      { root: scroller, rootMargin: margin, threshold: STEPS },
    );
    for (const head of heads) seen.observe(head);
  };

  const changed = new MutationObserver(watch);
  for (const body of bodies) changed.observe(body, { childList: true });
  watch();
  return () => {
    seen?.disconnect();
    changed.disconnect();
  };
};

export function useWholeColumns(keys: string): (scroller: HTMLElement | null) => (() => void) | undefined {
  return React.useMemo(() => watchColumns(keys), [keys]);
}
