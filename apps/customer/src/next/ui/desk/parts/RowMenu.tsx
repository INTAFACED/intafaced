/** What a right click on a row offers. The list itself comes with the first hand that nears a row (`RowMenuList.tsx`), so the desk doesn't carry it before. */
import { useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import type { MarketId } from '../../../plug';
import { boxOf } from '../../../base/size';
import { later } from '../../columns/later.tsx';
import { usePlug } from '../core';

export type RowOf = { is: 'position' | 'market'; market: MarketId } | { is: 'order'; id: string };
export interface RowMenuProps {
  of: RowOf;
  x: number;
  y: number;
  /** The row it stands for: the keyboard goes back there. */
  from: HTMLElement;
  close: () => void;
}
const List = later<RowMenuProps>(() => import('./RowMenuList').then((it) => it.RowMenuList));

/** For a list whose rows say with `data-row` what they are. `on` goes on the list, `menu` beside it. */
export function useRowMenu(of: (row: HTMLElement) => RowOf | null): {
  on: { onContextMenu: (e: MouseEvent) => void; onPointerEnter: () => void };
  menu: ReactNode;
} {
  const watching = usePlug().mode === 'watching',
    [at, put] = useState<Omit<RowMenuProps, 'close'> | null>(null),
    close = useCallback(() => put(null), []);
  return {
    on: {
      onPointerEnter: List.near,
      onContextMenu: (e) => {
        const on = e.target as Element,
          row = on.closest<HTMLElement>('[data-row]'),
          is = row && of(row);
        // Nobody trades from an account they only look at, and text that was marked is to be copied.
        if (watching || !row || !is || on.closest('input') || on.ownerDocument.getSelection()?.toString()) return;
        e.preventDefault();
        // The menu key has no place of its own: then it opens under the row.
        const r = boxOf(row),
          keyed = !e.clientX && !e.clientY;
        put({ of: is, from: row, x: keyed ? r.left + 12 : e.clientX, y: keyed ? r.bottom : e.clientY });
      },
    },
    menu: at && <List key={`${at.x} ${at.y}`} {...at} close={close} />,
  };
}
