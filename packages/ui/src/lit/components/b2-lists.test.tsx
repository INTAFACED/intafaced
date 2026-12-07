import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sortRows, Table, type Column } from './b2-table.js';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

interface Market {
  symbol: string;
  last: string;
}
const markets: Market[] = Array.from({ length: 200 }, (_, i) => ({ symbol: `C${i}/USDT`, last: `${i + 1}.5` }));
const columns: Column<Market>[] = [
  {
    key: 'name',
    label: 'Name',
    cell: (m) => (
      <a data-row-link="" href={`/coin/${m.symbol}`}>
        {m.symbol}
      </a>
    ),
    sortType: 'text',
  },
  {
    key: 'last',
    label: 'Price',
    cell: (m) => m.last,
    align: 'end',
    sortType: 'decimal',
    sortLabel: 'Sort by Price',
    cellMarks: () => ({ 'data-col': 'price' }),
  },
  { key: 'note', label: 'Note', cell: () => 'TEST' },
];

describe('table: sort, marks and virtual rows', () => {
  it('draws only the first window of a long list, with a spacer holding the rest and the true row count', () => {
    const out = html(<Table caption="Markets" columns={columns} rows={markets} rowKey={(m) => m.symbol} virtual={{ estimate: 60 }} />);
    const drawn = out.match(/<tr data-row=""/g)?.length ?? 0;
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(markets.length);
    expect(out).toContain('aria-rowcount="201"');
    expect(out).toContain('aria-rowindex="2"');
    expect(out).toMatch(
      new RegExp(`<tr aria-hidden="true" data-spacer=""><td colSpan="3" style="block-size:${(markets.length - drawn) * 60}px"></td></tr>`),
    );
  });

  it('draws every row of a short list, even when it may be virtual', () => {
    const out = html(
      <Table caption="Markets" columns={columns} rows={markets.slice(0, 50)} rowKey={(m) => m.symbol} virtual={{ estimate: 60 }} />,
    );
    expect(out.match(/<tr data-row=""/g)).toHaveLength(50);
    expect(out).not.toContain('data-spacer');
    expect(out).not.toContain('aria-rowcount');
    expect(out).toContain('data-index="49"');
  });

  it('sorts decimal strings exactly, past what a float holds', () => {
    const rows = [{ v: '9007199254740993.1' }, { v: '9007199254740993.01' }, { v: '2' }];
    const sorted = sortRows(rows, [{ id: 'v', value: (r: { v: string }) => r.v, sortType: 'decimal' }], {
      columnId: 'v',
      direction: 'desc',
    });
    expect(sorted.map((r) => r.v)).toEqual(['9007199254740993.1', '9007199254740993.01', '2']);
  });
});
