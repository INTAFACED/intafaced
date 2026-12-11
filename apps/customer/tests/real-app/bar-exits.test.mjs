import { describe, expect, it } from 'vitest';
import { barsByTime, exitsOnBothLevelBars } from './bar-exits.mjs';

// Edge's wire shape: prices are decimal strings. A bar that opens past the stop fills the stop at its open, which must be
// a number for the step's matcher.
const AT = Date.parse('2026-12-08T18:05:00Z');
const row = (ts, side, reason, price) => ({ ts, side, cells: ['', '', reason, '', '', price] });
const entry = row('2026-12-08T18:04:00.000Z', 'buy', 'Signal', '65304.00');
const levels = { stopPct: '0.001', targetPct: '0.001' };

describe('exitsOnBothLevelBars', () => {
  it('fills a bar that gapped past the stop at its open, as a number (J-algo-dev-05 #3)', () => {
    const bars = barsByTime([[AT, '65303.23', '65305.00', '65303.00', '65304.10', '0.01']]);
    const [hit, ...rest] = exitsOnBothLevelBars([entry, row('2026-12-08T18:05:00.000Z', 'sell', 'Stop loss', '65303.23')], bars, levels);
    expect(rest).toHaveLength(0);
    expect(typeof hit.fill).toBe('number');
    expect(Number(hit.exit.cells[5])).toBeCloseTo(hit.fill, 6);
  });

  it('fills a bar that opened inside both levels at the stop', () => {
    const bars = barsByTime([[AT, '65304.00', '65305.00', '65303.00', '65304.10', '0.01']]);
    const [hit] = exitsOnBothLevelBars([entry, row('2026-12-08T18:05:00.000Z', 'sell', 'Stop loss', '65303.34696')], bars, levels);
    expect(hit.fill).toBeCloseTo(65304 * (1 - 0.00001), 6);
  });

  it('leaves out a bar that reached only one level, and an exit with no bar', () => {
    const bars = barsByTime([[AT, '65304.00', '65304.20', '65303.00', '65304.10', '0.01']]);
    const exit = row('2026-12-08T18:05:00.000Z', 'sell', 'Stop loss', '65303.34696');
    expect(exitsOnBothLevelBars([entry, exit], bars, levels)).toHaveLength(0);
    expect(exitsOnBothLevelBars([entry, { ...exit, ts: '2026-12-08T18:06:00.000Z' }], bars, levels)).toHaveLength(0);
  });
});
