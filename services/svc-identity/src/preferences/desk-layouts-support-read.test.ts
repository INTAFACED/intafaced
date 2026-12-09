import { describe, expect, it } from 'vitest';
import type { SavedDeskLayout } from '@intafaced/contracts/desk-layouts-preferences';
import type { Sql } from 'postgres';
import { supportDeskLayoutsReadSchema } from '@intafaced/contracts';
import { deskLayoutsFor } from './desk-layouts-support-read.js';

/** svc-support's read of one account's saved desk layouts (J-charts-desk-19 #1): who may ask, and what "none" reads as. */

const USER = '11111111-1111-4111-8111-111111111111';
const LAYOUT: SavedDeskLayout = {
  id: 'scalp',
  name: 'TEST scalp',
  symbol: 'BTC/USDT',
  interval: '1m',
  desk: { v: 1, preset: 'classic', order: ['markets', 'chart', 'book', 'trades'], widths: {} },
  savedAt: '2026-11-18T10:00:00.000Z',
};

/** A tagged-template stand-in that answers every query with `rows`. */
// oxlint-disable-next-line garden/no-double-cast -- a tagged-template stand-in: no real handle exists in a unit test
const sqlAnswering = (rows: unknown[]) => (async () => rows) as unknown as Sql;

describe('deskLayoutsFor', () => {
  it('reads a free-form layout too, and the read keeps its panels', async () => {
    const free: SavedDeskLayout = {
      ...LAYOUT,
      id: 'grid',
      name: 'TEST grid',
      desk: {
        v: 2,
        columns: 24,
        panels: [{ id: 'later', type: 'liquidity-heatmap', settings: {}, grid: { x: 0, y: 0, w: 24, h: 10 } }],
      },
    };
    const value = { layouts: [LAYOUT, free], active: 'grid', deleted: [], defaults: { spot: 'grid' } };
    const read = await deskLayoutsFor(sqlAnswering([{ value }]), USER);
    expect(supportDeskLayoutsReadSchema.parse(read)).toEqual({ userId: USER, layouts: [LAYOUT, free], active: 'grid' });
  });
});
