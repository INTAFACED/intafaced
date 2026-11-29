import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney as kitMoney } from '@intafaced/ui/lit/templates';
import { displayLocale } from '@intafaced/i18n/display';
import { savePreferences } from '../shared/preferences';
import { fmtUsd } from './format';

// #9327: the kit and a room write one money figure the same way, in the language the person chose.
describe('money in the chosen language', () => {
  afterEach(() => {
    savePreferences({ language: 'en' });
  });

  it('German: the kit and a room both write 1234.50 USD as German money', () => {
    savePreferences({ language: 'de' });
    expect(displayLocale()).toBe('de');
    const kit = kitMoney({ value: '1234.50', asset: 'USD' });
    const room = fmtUsd('1234.50');
    expect(kit).toBe('1.234,50 $');
    expect(room).toBe(kit);
  });

  it('German: a negative and a zero figure match too', () => {
    savePreferences({ language: 'de' });
    expect(kitMoney({ value: '-50.00', asset: 'USD' })).toBe(fmtUsd('-50.00'));
    expect(kitMoney({ value: '0.00', asset: 'USD' })).toBe(fmtUsd('0'));
  });

  it('English is unchanged: $1,234.50', () => {
    expect(kitMoney({ value: '1234.50', asset: 'USD' })).toBe('$1,234.50');
    expect(fmtUsd('1234.50')).toBe('$1,234.50');
  });
});
