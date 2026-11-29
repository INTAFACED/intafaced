import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExportsBuilder } from './exports-builder';
import { PositionsBoard } from './positions-board';

// At a phone's width (390 px) these rooms must not squeeze: the dataset switcher keeps each label whole and scrolls
// sideways, and the positions table keeps readable column headers and scrolls sideways inside a column that cannot grow
// past the screen. jsdom draws no layout, so this checks the markup that gives that layout.
describe('Trade-ops rooms at phone width', () => {
  it('Exports: the dataset switcher keeps its full width inside a box that scrolls sideways', () => {
    const html = renderToStaticMarkup(<ExportsBuilder />);
    expect(html).toMatch(
      /<div class="max-w-full overflow-x-auto"><div [^>]*data-slot="segmented-control" aria-label="What to export" class="[^"]*\bw-max\b[^"]*"/,
    );
  });

  it('Positions: the table keeps a minimum width and its column cannot push the page wider than the screen', () => {
    const html = renderToStaticMarkup(<PositionsBoard />);
    expect(html).toContain('<div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">');
    expect(html).toMatch(/<table[^>]*style="min-width:1100px"/);
  });
});
