import { isSupportedLocale } from '@intafaced/i18n';
import { NoticeError } from './board.js';

const NOTICE_SOURCE_LANGUAGE = 'en';
const NOTICE_TITLE_MAX = 200;
const NOTICE_BODY_MAX = 8000;

export type NoticeText = { readonly title: string; readonly body: string };
export type NoticeTranslations = Readonly<Record<string, NoticeText>>;

export function translationsField(input: Readonly<Record<string, { title: string; body: string }>> | null | undefined): NoticeTranslations {
  if (!input) return {};
  const out: Record<string, NoticeText> = {};
  for (const [language, text] of Object.entries(input)) {
    if (language === NOTICE_SOURCE_LANGUAGE || !isSupportedLocale(language)) throw new NoticeError('notify.notice_translation_invalid');
    const title = text.title.trim();
    const body = text.body.trim();
    if (!title || !body || title.length > NOTICE_TITLE_MAX || body.length > NOTICE_BODY_MAX)
      throw new NoticeError('notify.notice_translation_invalid');
    out[language] = { title, body };
  }
  return out;
}

export function translationsForHash(translations: NoticeTranslations | undefined): [string, NoticeText][] {
  return Object.entries(translations ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([language, text]) => [language, { title: text.title, body: text.body }]);
}

export function translationsFromStored(value: unknown): NoticeTranslations {
  if (value === null || value === undefined) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new NoticeError('notify.notice_translation_invalid');
  const out: Record<string, NoticeText> = {};
  for (const [language, text] of Object.entries(value as Record<string, unknown>)) {
    const rec = text as Record<string, unknown> | null;
    if (!rec || typeof rec.title !== 'string' || typeof rec.body !== 'string') throw new NoticeError('notify.notice_translation_invalid');
    out[language] = { title: rec.title, body: rec.body };
  }
  return out;
}

export function inLanguage(
  source: NoticeText,
  translations: NoticeTranslations | undefined,
  language: string | null | undefined,
): NoticeText & { language: string } {
  const own = language ? translations?.[language] : undefined;
  return own
    ? { title: own.title, body: own.body, language: language! }
    : { title: source.title, body: source.body, language: NOTICE_SOURCE_LANGUAGE };
}
