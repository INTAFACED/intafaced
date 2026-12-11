import type { ReactNode } from 'react';

export type TableColumn<C extends string> = { id: C; label: ReactNode; start?: boolean };
export type TableRow<C extends string> = { id: string; cells: Record<C, ReactNode>; onPress?: () => void; chosen?: boolean };

/** A laptop table: heads at 40, rows at 52, figures at the end, the first column at the start. */
export function Table<C extends string>({
  columns,
  rows,
  label,
}: {
  columns: readonly TableColumn<C>[];
  rows: readonly TableRow<C>[];
  label: string;
}) {
  return (
    <table className="app-table" aria-label={label}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.id} scope="col" className={c.start ? 'app-table__l' : undefined}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.id}
            className={r.chosen ? 'app-table__sel' : undefined}
            aria-selected={r.chosen || undefined}
            onClick={r.onPress}
            tabIndex={r.onPress ? 0 : undefined}
            onKeyDown={
              r.onPress
                ? (e) => {
                    if (e.key === 'Enter') r.onPress?.();
                  }
                : undefined
            }
          >
            {columns.map((c) => (
              <td key={c.id} className={c.start ? 'app-table__l' : undefined}>
                {r.cells[c.id]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A table's first cell: a mark and a name. */
export function TableMark({ mark, children }: { mark?: ReactNode; children: ReactNode }) {
  return (
    <span className="app-table__mk">
      {mark}
      {children}
    </span>
  );
}
