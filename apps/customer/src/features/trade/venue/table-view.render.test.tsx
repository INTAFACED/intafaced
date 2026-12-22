// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { TableView } from '@intafaced/ui/lit/templates';
import { TableViewsProvider, useDeskTable } from './table-view';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const ROWS = [{ size: '1' }, { size: '3' }, { size: '2' }];
let sortBySize: () => void;
function Sizes({ table = 'mine', like = null }: { table?: string; like?: string | null }) {
  const { rows, tableProps } = useDeskTable(
    table,
    ROWS,
    { size: { type: 'decimal', value: (row: { size: string }) => row.size } },
    true,
    null,
    [],
    like,
  );
  sortBySize = () => tableProps.view!.onChange({ sort: ['-size'] });
  return <p data-hidden-columns={tableProps.view?.value.hide?.join(',') ?? ''}>{rows.map((row) => row.size).join('')}</p>;
}

function desk() {
  const host = document.createElement('div');
  const root = createRoot(host);
  let kept: Record<string, TableView> = {};
  const draw = (node: React.ReactElement) =>
    act(() =>
      root.render(
        <TableViewsProvider value={{ of: (table) => kept[table] ?? null, keep: (table, view) => void (kept = { ...kept, [table]: view }) }}>
          {node}
        </TableViewsProvider>,
      ),
    );
  return { draw, text: () => host.textContent, table: () => host.querySelector('p')!, set: (next: typeof kept) => void (kept = next) };
}

// Catches: a table that keeps its own sort after a layout reset, or after the arrangement made on another computer arrived.
it('a table sorted here follows a layout reset, and an arrangement made on another computer', () => {
  const { draw, text, set } = desk();
  draw(<Sizes />);
  act(() => sortBySize());
  expect(text()).toBe('321');
  set({});
  draw(<Sizes />);
  expect(text()).toBe('132');
  set({ mine: { sort: ['size'] } });
  draw(<Sizes />);
  expect(text()).toBe('123');
});

// Catches: a second list sorted by a choice made on the first; both arrangements are valid.
it('a list nobody arranged takes its columns from the first list, never its sort', () => {
  const { draw, text, table, set } = desk();
  set({ first: { hide: ['volume'], sort: ['size'] } });
  draw(<Sizes table="second" like="first" />);
  expect(table().dataset.hiddenColumns).toBe('volume');
  expect(text()).toBe('132');
  set({ first: { hide: ['volume'] }, second: { hide: [] } });
  draw(<Sizes table="second" like="first" />);
  expect(table().dataset.hiddenColumns).toBe('');
});
