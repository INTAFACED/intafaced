import { describe, expect, it } from 'vitest';
import { birthDateIso, countryOptions } from './sign-up';

describe('countryOptions', () => {
  it.each(['en', 'de', 'fr', 'ja', 'ar'])('names each country once in %s', (locale) => {
    const names = countryOptions(locale).map((o) => o.name);
    const twice = names.filter((name, i) => names.indexOf(name) !== i);
    expect(twice).toEqual([]);
  });

  it('keeps the current ISO code and drops the retired one', () => {
    const codes = new Set(countryOptions('en').map((o) => o.code));
    for (const current of ['GB', 'RS', 'DE', 'FR', 'RU', 'MM', 'CD', 'CW', 'VN', 'YE', 'ZW', 'VU', 'TL', 'BJ', 'BF']) {
      expect(codes.has(current), current).toBe(true);
    }
    for (const retired of ['UK', 'YU', 'CS', 'DD', 'FX', 'SU', 'BU', 'ZR', 'AN', 'VD', 'YD', 'RH', 'NH', 'TP', 'DY', 'HV']) {
      expect(codes.has(retired), retired).toBe(false);
    }
  });

  it('leaves out codes that name no country', () => {
    const codes = new Set(countryOptions('en').map((o) => o.code));
    for (const code of ['EU', 'UN', 'ZZ']) expect(codes.has(code), code).toBe(false);
  });
});

describe('birthDateIso', () => {
  // Catches: the plain day-first field read month first, so 03 04 1994 opens an account born on 4 March, or a day that does
  // not exist sent on for the trading checks.
  it('reads the day first, takes YYYY-MM-DD as it is, and refuses a day that does not exist', () => {
    for (const typed of ['14 03 1994', '14/03/1994', '14.03.1994', '14031994', ' 14 3 1994 ', '1994-03-14'])
      expect(birthDateIso(typed), typed).toBe('1994-03-14');
    expect(birthDateIso('03 04 1994')).toBe('1994-04-03');
    for (const typed of ['31 02 1994', '00 01 1994', '14 13 1994', '1994', '', '14 03 94', 'fourteen'])
      expect(birthDateIso(typed), typed).toBeNull();
  });
});
