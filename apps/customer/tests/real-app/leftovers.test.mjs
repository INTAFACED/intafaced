import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cancelLeftovers } from './leftovers.mjs';

// The venue as J-cex-spot-03 met it in run 47741018397: #6's first try stopped after its post-only buy rested, and the
// order stayed open for #6's retry and #7 to #9.
const SIM_174 = { venueClientOrderId: '0x3d88738b01b25758376b324faf16478a', venueOrderId: 'sim-174', side: 'buy', status: 'open' };

function venue(open) {
  const cancelled = [];
  return {
    cancelled,
    read: async () => open.filter((o) => !cancelled.includes(o.venueClientOrderId)),
    cancel: async (orders) => {
      cancelled.push(...orders.map((o) => o.venueClientOrderId));
      return true;
    },
  };
}

describe('cancelLeftovers', () => {
  it('cancels the order an earlier try left resting, so the next step starts with nothing open', async () => {
    const v = venue([SIM_174]);
    await expect(cancelLeftovers(v)).resolves.toEqual([SIM_174]);
    expect(v.cancelled).toEqual([SIM_174.venueClientOrderId]);
    await expect(v.read()).resolves.toEqual([]);
  });

  it('cancels nothing when nothing rests', async () => {
    const v = venue([]);
    await expect(cancelLeftovers(v)).resolves.toEqual([]);
    expect(v.cancelled).toEqual([]);
  });

  it('refuses when the venue keeps the order after the cancel', async () => {
    await expect(cancelLeftovers({ read: async () => [SIM_174], cancel: async () => true })).rejects.toThrow(
      /1 still rest after the cancel: 0x3d88738b01b25758376b324faf16478a/,
    );
  });

  it('refuses when the venue refuses the cancel', async () => {
    await expect(cancelLeftovers({ read: async () => [SIM_174], cancel: async () => false })).rejects.toThrow(/left 1 order/);
  });
});

// The first try's own failure in that run: a forced click on a refused order type ("Element is outside of the viewport")
// clicks a screen point, so it fails when the desk has scrolled or moved. Each refused control is pressed on itself.
describe('J-cex-spot-03 presses refused controls on themselves', () => {
  const source = readFileSync(new URL('./J-cex-spot-03.pw.mjs', import.meta.url), 'utf8');
  it('holds no forced click', () => {
    expect(source.match(/click\(\{\s*force:\s*true\s*\}\)/g) ?? []).toEqual([]);
  });
  it('starts every step on the venue desk from nothing resting', () => {
    expect(source).toMatch(/await startFromNothingResting\(/);
  });
});
