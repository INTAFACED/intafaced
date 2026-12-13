import { createTranslator } from '@intafaced/i18n';

const translator = createTranslator('en', undefined, { mode: 'prod', onMissing: () => undefined });

const CATALOG_ALIAS: Readonly<Record<string, string>> = {
  'support.not_found': 'error.notFound',
  'support.claim.not_found': 'error.notFound',
  'support.kb.not_published': 'error.notFound',
  'scope.denied': 'error.forbidden',
};

export function userCopy(key: string, params: Readonly<Record<string, string | number | bigint>> = {}): string {
  return translator.tUnsafe(CATALOG_ALIAS[key] ?? key, params);
}
