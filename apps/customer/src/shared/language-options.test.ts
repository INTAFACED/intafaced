import { describe, expect, it } from 'vitest';
import { localeCoverage } from '@intafaced/i18n';
import { languageOptions, writtenShare } from './language-options';
import { defineCopy } from './i18n';

// TEST data: an English-only feature beside a written one, so the share is partial as it is in the real app.
defineCopy('test.language.partial', { a: 'One', b: 'Two', c: 'Three', d: 'Four' }, { es: { a: 'Uno' } });

describe('language options (RC-home-ia-05)', () => {
  it('measures the written share from the registered copy, never rounds it up, and says 100 only for English', () => {
    expect(writtenShare('en').label).toBe('100');
    expect(writtenShare('de')).toMatchObject({ translated: 0, label: '0' });
    const es = writtenShare('es');
    expect(es.translated).toBeGreaterThan(0);
    expect(es.translated).toBeLessThan(es.total);
    expect(Number(es.label)).toBeLessThanOrEqual((es.translated * 100) / es.total);
    expect(Number(es.label)).toBeGreaterThan((es.translated * 100) / es.total - 1);
  });

  it('carries the package provenance: machine for a file written by a program, none for English and for a language with no file', () => {
    const { written, unwritten } = languageOptions();
    const byCode = new Map([...written, ...unwritten].map((option) => [option.code, option]));
    const files = new Map(localeCoverage().map((row) => [row.code, row]));
    expect(byCode.get('en')?.provenance).toBeNull();
    expect(byCode.get('de')?.provenance).toBeNull();
    expect(['human', 'machine']).toContain(byCode.get('es')?.provenance);
    expect(files.get('es')?.hasCatalog).toBe(true);
  });
});
