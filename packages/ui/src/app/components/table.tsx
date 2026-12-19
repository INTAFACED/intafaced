import type { ReactNode } from 'react';
import { useAppProduct } from '../../product.js';

export type TableColumn<C extends string> = { id: C; label: ReactNode; start?: boolean; desktopOnly?: boolean };

const columnClass = (c: { start?: boolean }) => (c.start ? 'app-table__l' : undefined);
export type TableRow<C extends string> = { id: string; cells: Record<C, ReactNode>; onPress?: () => void; chosen?: boolean };

export function Table<C extends string>({
  columns: every,
  rows,
  label,
}: {
  columns: readonly TableColumn<C>[];
  rows: readonly TableRow<C>[];
  label: string;
}) {
  const product = useAppProduct();
  const columns = every.filter((c) => !c.desktopOnly || product === 'desktop');
  return (
    <table className="app-table" aria-label={label}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.id} scope="col" className={columnClass(c)}>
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
              <td key={c.id} className={columnClass(c)}>
                {r.cells[c.id]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TableMark({ mark, children }: { mark?: ReactNode; children: ReactNode }) {
  return (
    <span className="app-table__mk">
      {mark}
      {children}
    </span>
  );
}
