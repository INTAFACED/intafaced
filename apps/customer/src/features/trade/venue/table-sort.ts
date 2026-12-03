/**
 * How a desk table is sorted, remembered by the desk around it: a desk that keeps its tables' sorting provides where it is
 * read and kept, by table; with none, a sort lasts as long as the table is on screen. The person's own press always shows
 * at once, whatever keeping it comes to.
 */
import type { SortState } from '@intafaced/ui/lit/templates';
import { createContext, useContext, useState } from 'react';

export interface TableSorts {
  of(table: string): SortState | null;
  keep(table: string, sort: SortState): void;
}

const TableSortsContext = createContext<TableSorts | null>(null);
export const TableSortsProvider = TableSortsContext.Provider;

export function useTableSort(table: string): [SortState | null, (next: SortState) => void] {
  const kept = useContext(TableSortsContext);
  const [pressed, setPressed] = useState<{ table: string; sort: SortState } | null>(null);
  const sort = pressed?.table === table ? pressed.sort : (kept?.of(table) ?? null);
  return [
    sort,
    (next) => {
      setPressed({ table, sort: next });
      kept?.keep(table, next);
    },
  ];
}
