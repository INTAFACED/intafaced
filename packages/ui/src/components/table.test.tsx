import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Table, type TableColumn, type TableProps } from './table.js';

// Everything here is TEST DATA written for these tests. None of it is a real market or balance.
interface Row {
  id: string;
  asset: string;
  amount: string | null;
  note?: string;
}

const columns: TableColumn<Row>[] = [
  { id: 'asset', header: 'Asset', value: (r) => r.asset, sortable: true, pin: 'start' },
  { id: 'amount', header: 'Amount', value: (r) => r.amount, numeric: true, sortable: true },
  { id: 'note', header: 'Note', value: (r) => r.note ?? null },
];

const rows: Row[] = [
  { id: 'r1', asset: 'AAA', amount: '0.1' },
  { id: 'r2', asset: 'BBB', amount: '0.123456789012345678' },
  { id: 'r3', asset: 'CCC', amount: null },
];

const html = (props: Partial<TableProps<Row>> = {}) =>
  renderToStaticMarkup(<Table<Row> label="Test rows" columns={columns} rows={rows} getRowId={(r) => r.id} {...props} />);

describe('Table markup', () => {
  it('right-aligns numeric columns with tabular figures and keeps every digit', () => {
    const out = html();
    expect(out).toContain('data-align="end"');
    expect(out).toContain('tabular-nums');
    expect(out).toContain('0.123456789012345678');
  });

  it('draws an unknown value as a dash, never a zero', () => {
    const out = html();
    expect(out).toContain('—');
    const row3 = out.slice(out.indexOf('CCC'));
    expect(row3).not.toMatch(/>0</);
  });
});

describe('Table virtualisation', () => {
  const many: Row[] = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, asset: `A${i}`, amount: `${i}.5` }));

  it('renders a window of rows with spacers, not all 5000', () => {
    const out = html({ rows: many, virtualize: true, maxHeight: 300, density: 'comfortable' });
    const rendered = out.match(/data-slot="table-row"/g)!.length;
    expect(rendered).toBeGreaterThan(5);
    expect(rendered).toBeLessThan(40);
    expect(out).toContain('data-slot="table-spacer"');
    expect(out).toContain('data-row-index="0"');
    expect(out).not.toContain('data-row-index="4999"');
  });
});
