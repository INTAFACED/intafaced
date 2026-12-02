import { useMemo } from 'react';
import { useApi } from '../../session';
import { usePreferences } from '../../../shared/preferences';
import { poolsCopy, type PoolsTranslate } from './copy';
import { createPoolsApi, type PoolsApi } from './pools-api';
import { localeDateTime } from '@intafaced/i18n/display';

/** The pool pages' copy, API and time formats in the reader's language. */
export function usePools(): { t: PoolsTranslate; api: PoolsApi; when: (date: Date) => string } {
  const { language } = usePreferences();
  const { t, renderedLocale } = poolsCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createPoolsApi(transport), [transport]);
  const when = (date: Date) => localeDateTime(date, { dateStyle: 'medium', timeStyle: 'short' }, renderedLocale);
  return { t, api, when };
}
