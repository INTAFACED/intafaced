import { describe, expect, it } from 'vitest';
import { deleteLayout, saveAs } from './saved-layouts';
import { EMPTY_DESK_LAYOUTS } from '@intafaced/contracts/desk-layouts-preferences';
import { presetLayout } from './workspace';

const NOW = new Date('2026-11-07T09:00:00.000Z');
const LATER = new Date('2026-11-07T09:05:00.000Z');
const saved = saveAs(EMPTY_DESK_LAYOUTS, { name: 'Scalp', symbol: 'BTC/USDT', interval: '15m', desk: presetLayout('advanced') }, NOW);
const scalp = saved.layouts[0]!;

describe('saved desk layouts', () => {




  it('a delete keeps the desks’ defaults another device saved', () => {
    const withDefaults = { ...saved, defaults: { spot: scalp.id, perps: 'other' } };
    expect(deleteLayout(withDefaults, scalp.id, LATER).defaults).toEqual({ spot: scalp.id, perps: 'other' });
  });
});
