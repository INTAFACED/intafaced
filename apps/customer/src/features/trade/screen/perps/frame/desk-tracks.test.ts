import { describe, expect, it } from 'vitest';
import type { DeskLinkContext, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { moveBorder, resetBorder, startFrom, treeOf, type Split, type Tree } from '../layouts';
import { deskAsDrawn } from './desk-fold';
import { cellPxOf, tracksOf } from './desk-tracks';

const BTC: DeskLinkContext = { symbol: 'BTC-PERP', venue: 'test-venue', kind: 'perpetual' };
const trade = startFrom('trade', { desk: BTC, other: { ...BTC, symbol: 'ETH-PERP' } });
const FLEX = 'minmax(0, 1fr)';

function splitAt(desk: DeskWorkspaceV2, path: string): Split {
  const find = (tree: Tree | null): Split | null =>
    !tree || tree.kind === 'panel' ? null : tree.path === path ? tree : (find(tree.a) ?? find(tree.b));
  const found = find(treeOf(desk));
  if (!found) throw new Error(`no border at ${path}`);
  return found;
}

// Catches: a wider window stretching the book, the ticket and the trades instead of the chart, which no type or lint sees.
describe('the docked columns', () => {
  it('keep the size the design gives them while the chart takes the rest', () => {
    const tracks = (path: string) => tracksOf(splitAt(trade, path), trade);
    expect(tracks('')).toEqual([FLEX, 'min(var(--ds-track-deck), 60%)']);
    expect(tracks('a')).toEqual([FLEX, 'min(var(--ds-track-tape), 60%)']);
    expect(tracks('aa')).toEqual([FLEX, 'min(var(--ds-track-ticket), 60%)']);
    expect(tracks('aaa')).toEqual([FLEX, 'min(var(--ds-track-book), 60%)']);
    expect(tracks('b')).toEqual(['minmax(0, var(--ds-track-positions))', FLEX]);
  });

  // Catches: a border that snaps back after a person drags it, because the docked size wins over the one they chose.
  it('change with the border a person moves, and come back when it is put back', () => {
    const wider = moveBorder(trade, 'aaa', 10);
    expect(tracksOf(splitAt(wider, 'aaa'), wider)[1]).toBe('min(calc(var(--ds-track-book) * 6 / 4), 60%)');
    expect(cellPxOf(splitAt(wider, 'aaa'), wider, { a: 1_000, b: 390 })).toBe(65);
    expect(tracksOf(splitAt(resetBorder(wider, 'aaa'), 'aaa'), resetBorder(wider, 'aaa'))[1]).toBe('min(var(--ds-track-book), 60%)');
  });
});

// Catches: a laptop's window saving its folded columns, so that the same desk opens without its trades or orders on a wide screen.
describe('on a laptop', () => {
  const ids = (desk: DeskWorkspaceV2) => desk.panels.map((panel) => panel.id);

  it('the trades fold into the book and the orders into the positions, and what is saved keeps both', () => {
    expect(ids(deskAsDrawn(trade, 'half'))).toEqual(['chart', 'depth', 'order', 'tape', 'positions', 'orders']);
    const laptop = deskAsDrawn(trade, 'laptop');
    expect(ids(laptop)).toEqual(['chart', 'depth', 'order', 'positions']);
    const moved = moveBorder(trade, '', 14);
    expect(ids(moved)).toEqual(ids(trade));
    expect(tracksOf(splitAt(deskAsDrawn(moved, 'laptop'), ''), moved)).toEqual([FLEX, 'min(calc(var(--ds-track-deck) * 10 / 7), 60%)']);
  });
});
