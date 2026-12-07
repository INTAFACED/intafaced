import { describe, expect, it } from 'vitest';
import { shownLine } from './open-items';

describe('open custody items, in words', () => {
  it('never hides a cut page', () => {
    expect(shownLine({ items: [], total: 0 })).toBe('Showing 0 of 0.');
    expect(shownLine({ items: new Array(50).fill(null), total: 120 })).toBe('Showing 50 of 120.');
  });
});
