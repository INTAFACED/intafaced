import { observeResize } from './outside';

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
    const endOf = (mark: string) => {
      const marked = list.querySelector(mark);
      const row = marked && [...list.children].find((child) => child.contains(marked));
      return row ? Math.ceil(row.getBoundingClientRect().bottom - list.getBoundingClientRect().top + list.scrollTop) : 0;
    };
    const measure = () => {
      const box = list.getBoundingClientRect();
      const padding = parseFloat(getComputedStyle(room).paddingBlockEnd) || 0;
      const roomEnd = room.getBoundingClientRect().top + room.clientTop + room.clientHeight - padding - room.scrollTop;
      const free = Math.floor(roomEnd - box.top - (foot.getBoundingClientRect().bottom - box.bottom));
      const least = `${Math.max(endOf(always), Math.min(free, endOf(whenRoom)))}px`;
      if (list.style.getPropertyValue(property) !== least) list.style.setProperty(property, least);
    };
    let unwatch = () => {};
    const watch = () => {
      unwatch();
      unwatch = observeResize([room, foot, ...list.children], measure);
      measure();
    };
    watch();
    const rows = new MutationObserver(watch);
    rows.observe(list, { childList: true });
    return () => {
      rows.disconnect();
      unwatch();
    };
  };
}
