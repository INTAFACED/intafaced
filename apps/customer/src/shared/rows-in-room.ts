export interface RowsInRoom {
  readonly column: string;
  readonly under: string;
  readonly always: string;
  readonly whenRoom: string;
  readonly property: string;
}

export function keepRowsInRoom({ column, under, always, whenRoom, property }: RowsInRoom) {
  return (list: HTMLElement | null) => {
    if (!list) return;
    const room = list.closest<HTMLElement>(column);
    const foot = list.parentElement?.querySelector<HTMLElement>(under);
    if (!room || !foot) return;

    let padding = parseFloat(getComputedStyle(room).paddingBlockEnd) || 0;
    let frame = 0;

    const endOf = (mark: string, listTop: number, scrollTop: number) => {
      const marked = list.querySelector(mark);
      if (!marked) return 0;
      let row: Element | null = marked;
      while (row && row.parentElement !== list) row = row.parentElement;
      return row ? Math.ceil(row.getBoundingClientRect().bottom - listTop + scrollTop) : 0;
    };

    const measure = () => {
      frame = 0;
      const box = list.getBoundingClientRect();
      const roomBox = room.getBoundingClientRect();
      const footBox = foot.getBoundingClientRect();
      const roomEnd = roomBox.top + room.clientTop + room.clientHeight - padding - room.scrollTop;
      const free = Math.floor(roomEnd - box.top - (footBox.bottom - box.bottom));
      const scrollTop = list.scrollTop;
      const least = `${Math.max(endOf(always, box.top, scrollTop), Math.min(free, endOf(whenRoom, box.top, scrollTop)))}px`;
      if (list.style.getPropertyValue(property) !== least) list.style.setProperty(property, least);
    };

    const schedule = () => {
      if (frame !== 0) return;
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(measure);
      else measure();
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target === room) padding = parseFloat(getComputedStyle(room).paddingBlockEnd) || 0;
        }
        schedule();
      });
      ro.observe(room);
      ro.observe(foot);
      for (const child of list.children) ro.observe(child);
    }

    measure();

    const rows = new MutationObserver((records) => {
      if (ro) {
        for (const record of records) {
          for (const node of record.removedNodes) {
            if (node instanceof Element) ro.unobserve(node);
          }
          for (const node of record.addedNodes) {
            if (node instanceof Element) ro.observe(node);
          }
        }
      }
      schedule();
    });
    rows.observe(list, { childList: true });

    return () => {
      rows.disconnect();
      ro?.disconnect();
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    };
  };
}
