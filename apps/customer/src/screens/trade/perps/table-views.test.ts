// How a panel keeps its tables' views: read back as written, a cleared sort kept cleared, nothing this desk can't
// read, and a panel's settings never past the cap the account's record refuses (the tables arranged longest ago go first).
import { DESK_PANEL_SETTINGS_MAX_CHARS, deskPanelSchema } from '@intafaced/contracts/desk-layouts-preferences';
import { describe, expect, it } from 'vitest';
import { readTableView, withTableView } from './table-views';

const panel = (settings: Record<string, unknown>) =>
  deskPanelSchema.parse({ id: 'positions', type: 'positions', settings, grid: { x: 0, y: 0, w: 6, h: 6 } });

describe('a panel’s tables', () => {
  it('reads back what it kept; a cleared sort stays cleared; empty fields are not written', () => {
    const tables = withTableView({}, 'positions', { order: ['mark'], hide: [], sort: [], filter: {}, w: { mark: 96.4 } });
    expect(readTableView(tables, 'positions')).toEqual({ order: ['mark'], sort: [], w: { mark: 96 } });
    expect(readTableView(tables, 'orders')).toBeNull();
    // What it writes passes the layouts contract.
    expect(() => panel({ tables })).not.toThrow();
  });

  it('a value it can’t read is the table’s default, never an error', () => {
    expect(readTableView({ positions: { sort: 'mark' } }, 'positions')).toBeNull();
    expect(readTableView('nonsense', 'positions')).toBeNull();
    expect(readTableView(undefined, 'positions')).toBeNull();
  });

  it('keeps each table its own, the newest last arranged', () => {
    let settings: Record<string, unknown> = {};
    for (const table of ['positions', 'orders', 'positions'])
      settings = { tables: withTableView(panel(settings).settings, table, { sort: [table] }) };
    expect(readTableView(settings.tables as never, 'positions')).toEqual({ sort: ['positions'] });
    expect(readTableView(settings.tables as never, 'orders')).toEqual({ sort: ['orders'] });
    const ages = settings.tables as Record<string, { n: number }>;
    expect(ages.positions!.n).toBeGreaterThan(ages.orders!.n);
  });

  it('past the cap, forgets the tables arranged longest ago, then this one’s widths, and stays inside the cap', () => {
    const wide = (k: number) => ({
      filter: { market: { has: 'x'.repeat(190) } },
      order: Array.from({ length: 40 }, (_, i) => `c${k}-${i}`),
    });
    let settings: Record<string, unknown> = {};
    for (let k = 0; k < 10; k++) settings = { tables: withTableView(panel(settings).settings, `t${k}`, wide(k)) };
    const kept = Object.keys(settings.tables as object);
    expect(kept).toContain('t9');
    expect(kept).not.toContain('t0');
    expect(JSON.stringify(settings).length).toBeLessThanOrEqual(DESK_PANEL_SETTINGS_MAX_CHARS);
    expect(() => panel(settings)).not.toThrow();
    // One table alone too wide: its widths go first.
    const widths = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`column-with-a-long-name-${i}`, 120]));
    const alone = withTableView({}, 'big', { w: widths, order: Array.from({ length: 64 }, (_, i) => `column-with-a-long-name-${i}`) });
    expect(readTableView(alone, 'big')?.w).toBeUndefined();
    expect(JSON.stringify({ tables: alone }).length).toBeLessThanOrEqual(DESK_PANEL_SETTINGS_MAX_CHARS);
  });
});
