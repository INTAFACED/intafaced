import { describe, expect, it } from 'vitest';
import { loanCopy, loanStatusLabel } from './loan-copy';

const unavailable = { en: 'Status unavailable', es: 'Estado no disponible', fr: 'Statut indisponible' } as const;

describe('customer loan status labels', () => {
  for (const locale of ['en', 'es', 'fr'] as const) {
    it(`hides unknown and inherited-property codes in ${locale}`, () => {
      const copy = loanCopy.forLocale(locale);
      for (const status of ['', 'future_internal_code', 'ACTIVE', ' active ', 'constructor', 'toString', '__proto__', '<script>']) {
        expect(loanStatusLabel(status, copy)).toBe(unavailable[locale]);
      }
    });
  }
});
