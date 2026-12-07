import { describe, it, expect, vi } from 'vitest';
import { portalAmount } from '../presentation';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
describe('asset display precision', () => {
  it.each(['USD', 'USDT'])('formats %s through bigint with carry and no Number round trip', (asset) => {
    expect(portalAmount('9007199254740993.123456789123456789', asset)).toBe('9,007,199,254,740,993.12');
    expect(portalAmount('999.999', asset)).toBe('1,000.00');
    expect(portalAmount('0', asset)).toBe('0.00');
    // One formatter (ui/format.ts): a non-zero amount below one cent keeps its digits, it is never shown as zero.
    expect(portalAmount('0.000000000000000001', asset)).toBe('0.000000000000000001');
  });
});
