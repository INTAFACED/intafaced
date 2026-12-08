import { describe, expect, it } from 'vitest';
import { uiViewRequestId } from './ui-view-preferences.js';

describe('ui.view record', () => {
  it('names a write by person and version, never at random', () => {
    expect(uiViewRequestId('ABC', 3)).toBe('ui-view:abc:3');
    expect(uiViewRequestId('abc', 3)).toBe(uiViewRequestId('ABC', 3));
    expect(uiViewRequestId('abc', 4)).not.toBe(uiViewRequestId('abc', 3));
  });
});
