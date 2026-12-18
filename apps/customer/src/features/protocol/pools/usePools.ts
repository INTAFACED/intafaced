import { useMemo } from 'react';
import { useApi } from '../../session';
import { usePreferences } from '../../../shared/preferences';
import { poolsCopy, type PoolsTranslate } from './copy';
import { createPoolsApi, type PoolsApi } from './pools-api';
import { stamp } from '../../../shared/time';

export function usePools(): { t: PoolsTranslate; api: PoolsApi; when: (date: Date) => string } {
  const { language, timeZone } = usePreferences();
  const { t } = poolsCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createPoolsApi(transport), [transport]);
  const when = (date: Date) => stamp(date, timeZone);
  return { t, api, when };
}
