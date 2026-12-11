// The perp desk's chart ids: each chart that keeps its own settings is named by its panel and the moment it first
// kept one, in the shape the account's door accepts.
import { describe, expect, it } from 'vitest';
import { deskChartIdSchema } from '@intafaced/contracts/desk-settings-preferences';
import { newChartId } from './desk-chart-record';

describe('a chart id', () => {
  it('is one the account accepts, whatever the panel id', () => {
    for (const panel of ['chart', 'chart-2', 'Chart_Two', '-'.repeat(80), ''])
      expect(deskChartIdSchema.safeParse(newChartId(panel, Date.UTC(2026, 11, 5))).success, panel).toBe(true);
  });

  it('differs for the same panel at another moment, and names the panel', () => {
    const at = Date.UTC(2026, 11, 5);
    expect(newChartId('chart-2', at)).toBe(`chart-2-${at.toString(36)}`);
    expect(newChartId('chart-2', at)).not.toBe(newChartId('chart-2', at + 1));
  });
});
