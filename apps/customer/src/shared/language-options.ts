import { localeProvenance } from '@intafaced/i18n';
import { customerCopyCoverage } from './i18n';
import { uiLocales, type UiLocale } from './locale';

export type LanguageOption = {
  code: UiLocale;
  nativeName: string;
  englishName: string;
  share: string;
  written: boolean;
  provenance: 'human' | 'machine' | null;
};

export function writtenShare(code: UiLocale): { translated: number; total: number; label: string } {
  const rows = customerCopyCoverage(code);
  if (code === 'en') return { translated: 1, total: 1, label: '100' };
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const translated = rows.reduce((sum, row) => sum + row.translated, 0);
  if (total === 0 || translated === 0) return { translated, total, label: '0' };
  const percent = (translated * 100) / total;
  return { translated, total, label: percent < 1 ? '<1' : String(Math.floor(percent)) };
}

export function languageOptions(): { written: LanguageOption[]; unwritten: LanguageOption[] } {
  const written: LanguageOption[] = [];
  const unwritten: LanguageOption[] = [];
  for (const entry of uiLocales) {
    const code = entry.code as UiLocale;
    const share = writtenShare(code);
    const option: LanguageOption = {
      code,
      nativeName: entry.nativeName,
      englishName: entry.englishName,
      share: share.label,
      written: code === 'en' || share.translated > 0,
      provenance: code === 'en' ? null : localeProvenance(code),
    };
    (option.written ? written : unwritten).push(option);
  }
  written.sort((a, b) => (a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.nativeName.localeCompare(b.nativeName)));
  return { written, unwritten };
}
