import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { cellKind } from './CategoryGrid';
import { mergeRows } from './use-category-prefs';
import type { CategoryPrefRow } from './notify-api';

const row = (over: Partial<CategoryPrefRow>): CategoryPrefRow => ({
  category: 'promotions',
  channel: 'email',
  enabled: true,
  locked: false,
  configured: true,
  notConnected: null,
  ...over,
});

describe('category grid', () => {
  it('names why a cell cannot be changed: not connected first, then not set up, then fixed on', () => {
    expect(cellKind(row({ notConnected: 'vendor.sms', configured: false, locked: true }))).toBe('notConnected');
    expect(cellKind(row({ configured: false, locked: true }))).toBe('platformOff');
    expect(cellKind(row({ locked: true }))).toBe('locked');
    expect(cellKind(row({}))).toBe('free');
  });

  it('replaces only the rows the service returned', () => {
    const current = [row({ channel: 'email' }), row({ channel: 'sms', enabled: true })];
    const merged = mergeRows(current, [row({ channel: 'sms', enabled: false })]);
    expect(merged.map((r) => [r.channel, r.enabled])).toEqual([
      ['email', true],
      ['sms', false],
    ]);
  });
});
