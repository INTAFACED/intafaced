import { describe, expect, it } from 'vitest';
import { isDeskLayout, presetLayout, swapWidgets } from './workspace';

describe('a stored layout', () => {
  it('is used only when the desk can draw every part of it', () => {
    expect(isDeskLayout(presetLayout('advanced'))).toBe(true);
    expect(isDeskLayout(swapWidgets(presetLayout('advanced'), 'book', 'markets'))).toBe(true);
    for (const broken of [
      null,
      'classic',
      { ...presetLayout('classic'), v: 2 },
      { ...presetLayout('classic'), preset: 'mimic' },
      { ...presetLayout('classic'), order: ['markets', 'chart'] },
      { ...presetLayout('classic'), order: ['markets', 'chart', 'chart'] },
      { ...presetLayout('classic'), order: ['markets', 'chart', 'book', 'trades'] },
      { ...presetLayout('classic'), widths: { markets: 2, book: 16.5 } },
      { ...presetLayout('classic'), widths: { markets: Number.NaN, book: 16.5 } },
      { ...presetLayout('classic'), widths: { book: 16.5 } },
    ]) {
      expect(isDeskLayout(broken), JSON.stringify(broken)).toBe(false);
    }
  });
});
