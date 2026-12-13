import { describe, expect, it } from 'vitest';
import { zoneLabel } from './zone-label';

describe('zoneLabel', () => {
  // Catches: Settings' Time zone line showing the raw IANA name ("Asia/Makassar") where the drawing reads "Bali, WITA (UTC+8)".
  it('names the place, its abbreviation and its offset, never the raw zone name', () => {
    const at = new Date('2026-12-13T00:00:00Z');
    expect(zoneLabel('Asia/Makassar', at)).toBe('Bali, WITA (UTC+8)');
    expect(zoneLabel('Asia/Tokyo', at)).toBe('Tokyo (UTC+9)');
    expect(zoneLabel('America/New_York', at)).toBe('New York (UTC-5)');
    expect(zoneLabel('UTC', at)).toBe('UTC');
  });
});
