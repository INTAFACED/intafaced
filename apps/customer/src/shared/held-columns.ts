import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

const partsOf = (at: RefObject<HTMLElement | null>) => {
  const table = at.current?.querySelector('table') ?? null;
  return table && { table, heads: [...table.querySelectorAll<HTMLElement>('thead th')] };
};
const share = (width: number, of: number) => `${(width / of) * 100}%`;

/** Keeps every column of a table where it stood while a row is being changed, whatever its cells hold by then. Measure before the change is drawn. */
export function useHeldColumns(at: RefObject<HTMLElement | null>, held: boolean): () => void {
  const was = useRef<{ table: string; heads: readonly string[] } | null>(null);
  useLayoutEffect(() => {
    const now = held ? partsOf(at) : null;
    const kept = was.current;
    if (!now || !kept || kept.heads.length !== now.heads.length) return;
    const { table, heads } = now;
    Object.assign(table.style, { tableLayout: 'fixed', width: kept.table });
    heads.forEach((head, i) => (head.style.width = kept.heads[i]!));
    return () => {
      Object.assign(table.style, { tableLayout: '', width: '' });
      for (const head of heads) head.style.width = '';
    };
  }, [at, held]);
  return useCallback(() => {
    const now = held ? null : partsOf(at);
    const room = now?.table.parentElement?.clientWidth;
    if (!now || !room) return;
    const whole = now.table.getBoundingClientRect().width;
    was.current = { table: share(whole, room), heads: now.heads.map((head) => share(head.getBoundingClientRect().width, whole)) };
  }, [at, held]);
}
