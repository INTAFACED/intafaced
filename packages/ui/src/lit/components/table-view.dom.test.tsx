// @vitest-environment happy-dom
/**
 * The kit's Table arranged by the person, driven as a person does: its settings hide a column, move one and size
 * one; a header press and a Shift press sort by two; a filter leaves the rows it matches, says how many, and its chip takes
 * it off. Without `view` the table draws as it always did: no settings key, no edges, no new marks.
 */
import * as React from 'react';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { filterRows, sortRowsBy, sortsOf, Table, type Column, type TableView, type TableViewWords } from './b2-table.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Row {
  id: string;
  side: string;
  pnl: string;
}
const ROWS: Row[] = [
  { id: 'a', side: 'long', pnl: '2' },
  { id: 'b', side: 'short', pnl: '5' },
  { id: 'c', side: 'long', pnl: '9' },
  { id: 'd', side: 'short', pnl: '1' },
];
const COLUMNS: Column<Row>[] = [
  { key: 'id', label: 'Market', cell: (r) => r.id, fixed: 'start', sortType: 'text' },
  { key: 'side', label: 'Side', cell: (r) => r.side, sortType: 'text' },
  { key: 'pnl', label: 'Result', cell: (r) => r.pnl, align: 'end', sortType: 'decimal' },
  { key: 'note', label: 'Note', cell: () => '—' },
  { key: 'keys', label: '', chooserLabel: 'Keys', cell: () => 'x', fixed: 'end' },
];
const SORTABLE = [
  { id: 'id', sortType: 'text' as const, value: (r: Row) => r.id },
  { id: 'side', sortType: 'text' as const, value: (r: Row) => r.side },
  { id: 'pnl', sortType: 'decimal' as const, value: (r: Row) => r.pnl },
];
const WORDS: TableViewWords = {
  key: 'Customise view',
  open: (table) => `Arrange ${table}`,
  columns: 'Columns',
  earlier: (c) => `Move ${c} earlier`,
  later: (c) => `Move ${c} later`,
  wider: (c) => `Widen ${c}`,
  narrower: (c) => `Narrow ${c}`,
  resetWidths: 'Reset widths',
  sort: 'Sort',
  sortSaid: (c, d) => `${c} ${d}`,
  reverseSort: (c) => `Reverse ${c}`,
  removeSort: (c) => `Stop sorting by ${c}`,
  thenBy: 'Then by',
  noSort: 'None',
  filter: 'Filter',
  contains: (c) => `${c} contains`,
  from: (c) => `${c} from`,
  to: (c) => `${c} to`,
  filterSaid: (c, f) => ('has' in f ? `${c}: ${f.has}` : `${c} filtered`),
  removeFilter: (said) => `Remove filter: ${said}`,
  shown: (n, of) => `${n} of ${of} shown`,
  clearFilters: 'Clear filters',
  noMatch: 'No rows match the filters.',
};

const kept: TableView[] = [];
function Arranged({ start = {} }: { start?: TableView }) {
  const [view, setView] = React.useState<TableView>(start);
  const sorts = sortsOf(view);
  const rows = sortRowsBy(filterRows(ROWS, SORTABLE, view.filter ?? {}), SORTABLE, sorts);
  return (
    <Table
      caption="Positions"
      columns={COLUMNS}
      rows={rows}
      rowKey={(r) => r.id}
      rowMarks={(r) => ({ 'data-id': r.id })}
      view={{
        value: view,
        sorts,
        total: ROWS.length,
        filters: { side: 'text', pnl: 'range' },
        words: WORDS,
        onChange: (next) => {
          kept.push(next);
          setView(next);
        },
      }}
    />
  );
}

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  kept.length = 0;
});
function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
const $ = <T extends Element = HTMLElement>(css: string) => document.querySelector<T>(css);
const heads = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/\d$/, '') ?? '');
const ids = () => [...document.querySelectorAll('tbody tr[data-id]')].map((tr) => tr.getAttribute('data-id')).join('');
const byName = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, input, select')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent === name,
  );
const labelled = (text: string) => {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === text);
  return (label?.querySelector('input') ?? document.getElementById(label?.getAttribute('for') ?? '')) as HTMLInputElement | null;
};
const click = (el: Element | null | undefined, init: MouseEventInit = {}) => {
  if (!el) throw new Error('nothing to press');
  act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })));
};
const type = (input: HTMLInputElement | null, text: string) => {
  if (!input) throw new Error('no field');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
async function openSettings() {
  await act(async () => byName('Customise view')!.click());
}

describe('a table the person arranges', () => {
  it('hides a column and moves one, the fixed ones staying at the ends', async () => {
    render(<Arranged />);
    expect(heads()).toEqual(['Market', 'Side', 'Result', 'Note', '']);
    await openSettings();
    click(labelled('Note'));
    expect(heads()).toEqual(['Market', 'Side', 'Result', '']);
    click(byName('Move Result earlier'));
    expect(heads()).toEqual(['Market', 'Result', 'Side', '']);
    expect(kept.at(-1)).toEqual({ hide: ['note'], order: ['pnl', 'side', 'note'] });
    // The fixed columns are not offered.
    expect(byName('Move Market earlier')).toBeUndefined();
    click(labelled('Note'));
    expect(heads()).toEqual(['Market', 'Result', 'Side', 'Note', '']);
    expect(kept.at(-1)).toEqual({ order: ['pnl', 'side', 'note'] });
  });

  it('sorts by two: a press sorts by one alone, a Shift press adds the next', () => {
    render(<Arranged />);
    const head = (name: string) => [...document.querySelectorAll<HTMLElement>('th .lt-sort')].find((b) => b.textContent?.startsWith(name));
    click(head('Side'));
    expect(ids()).toBe('acbd');
    click(head('Result'), { shiftKey: true });
    expect(ids()).toBe('cabd');
    expect(kept.at(-1)?.sort).toEqual(['side', '-pnl']);
    expect(head('Side')!.closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    expect(head('Result')!.closest('th')!.getAttribute('aria-sort')).toBe('none');
    expect(head('Result')!.querySelector('.lt-sort-rank')?.textContent).toBe('2');
    // A plain press on another column: that column alone.
    click(head('Result'));
    expect(kept.at(-1)?.sort).toEqual(['-pnl']);
    expect(ids()).toBe('cbad');
  });

  it('adds the next sort key from the settings, the way by keyboard or on a phone', async () => {
    render(<Arranged start={{ sort: ['side'] }} />);
    await openSettings();
    const select = document.querySelector<HTMLSelectElement>('.lt-table-menu select');
    if (!select) throw new Error('no Then by choice');
    act(() => {
      select.value = 'pnl';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(kept.at(-1)?.sort).toEqual(['side', '-pnl']);
    expect(ids()).toBe('cabd');
    click(byName('Stop sorting by Side'));
    expect(kept.at(-1)?.sort).toEqual(['-pnl']);
  });

  it('filters, says how many it leaves, and a chip takes its filter off; none left says so', async () => {
    render(<Arranged />);
    await openSettings();
    type(labelled('Side contains'), 'lo');
    expect(ids()).toBe('ac');
    expect($('.lt-table-count')?.textContent).toBe('2 of 4 shown');
    type(labelled('Result from'), '3');
    expect(ids()).toBe('c');
    type(labelled('Result to'), '1.');
    // A bound still being typed asks nothing yet, and stays in its field.
    expect(labelled('Result to')!.value).toBe('1.');
    type(labelled('Result to'), '1');
    expect(ids()).toBe('');
    expect($('tr[data-no-match] td')?.textContent).toBe('No rows match the filters.');
    click(byName('Remove filter: Side: lo'));
    expect(kept.at(-1)?.filter).toEqual({ pnl: { min: '3', max: '1' } });
    click(byName('Clear filters'));
    expect(kept.at(-1)).toEqual({});
    expect(ids()).toBe('abcd');
  });

  it('sizes a column from the settings: every shown column keeps its width, and Reset gives them back', async () => {
    render(<Arranged />);
    await openSettings();
    click(byName('Widen Side'));
    const w = kept.at(-1)?.w ?? {};
    expect(Object.keys(w).sort()).toEqual(['id', 'keys', 'note', 'pnl', 'side']);
    expect(w.side).toBe(w.pnl! + 16);
    expect($('table')!.hasAttribute('data-sized')).toBe(true);
    expect($<HTMLElement>('th[data-col-key="side"]')!.style.inlineSize).toBe(`${w.side}px`);
    click(byName('Reset widths'));
    expect(kept.at(-1)).toEqual({});
    expect($('table')!.hasAttribute('data-sized')).toBe(false);
  });

  it('without a view, the table draws as before: no settings key, no edges, no marks of its own', () => {
    const plain = renderToStaticMarkup(
      <Table caption="Positions" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} sort={null} onSort={() => undefined} />,
    );
    expect(plain).not.toMatch(/data-view|data-sized|data-col-key|lt-col-edge|lt-table-tools|lt-table-view|style=/);
    expect(plain.startsWith('<table class="lt-table" data-mode="simple"><caption')).toBe(true);
  });
});
