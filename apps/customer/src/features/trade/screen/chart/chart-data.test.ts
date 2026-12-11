import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { legendValues } from './chart-data';

const candle = (t: number, o: string, h: string, l: string, c: string, v = '1'): Candle => ({ t, o, h, l, c, v, filled: false });



describe('legendValues', () => {

  it("writes the candle's volume beside its prices, never rounded to zero (#12140)", () => {
    expect(legendValues(candle(0, '100', '110', '100', '110', '1234.5'), '0.01').volume).toBe('1.2K');
    expect(legendValues(candle(0, '100', '110', '100', '110', '0.000000003'), '0.01').volume).toBe('0.000000003');
    expect(legendValues(candle(0, '100', '100', '100', '100', '0'), '0.01').volume).toBe('0');
  });

  it('keeps a large or long volume short enough for a phone (#12168)', () => {
    const vol = (v: string, locale = 'en') => legendValues(candle(0, '100', '110', '100', '110', v), '0.01', locale).volume;
    expect(vol('12345.12345678')).toBe('12.3K');
    expect(vol('999.98765432')).toBe('999.9877');
    expect(vol('999999.99')).toBe('1.0M');
    expect(vol('2500000000')).toBe('2.5B');
    expect(vol('12345.12345678', 'fr')).toBe('12,3K');
    expect(vol('0.000000003')).toBe('0.000000003');
  });

});

