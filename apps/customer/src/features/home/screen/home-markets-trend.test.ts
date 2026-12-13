import { describe, expect, it } from 'vitest';
import { trendOf } from './app-parts';
import { num } from './deps';

describe('the 24h trend of a market', () => {
  // Catches: the number part draws a typographic minus, so a check on the drawn text coloured every falling market as a gain on Home (CI review note on 4c05a43).
  it('reads its sign from the figure, not from the drawn text with its typographic minus', () => {
    expect(num.percent('-2.14')).not.toMatch(/^-/);
    expect(trendOf('-2.14')).toBe('loss');
    expect(trendOf('1.59')).toBe('gain');
    expect(trendOf(null)).toBe('flat');
  });
});
