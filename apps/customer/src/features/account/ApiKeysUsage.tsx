import { useMemo } from 'react';
import { accountUsageOutputSchema, type AccountUsageOutput } from '@intafaced/contracts/api-rate-limits';
import { Figures, Icon, Note, Panel, PLine, Skel } from '@intafaced/ui/app';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { num } from '../../data/figures';
import type { ApiClient, ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { apiKeysCopy as copy } from './api-keys-copy';
import { Failure } from './kit-parts';

const readAccountUsage = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<AccountUsageOutput>> =>
  api.plain('edge', '/rate-limits/usage', accountUsageOutputSchema, { signal });

export function ApiKeysUsage() {
  const { t, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readAccountUsage(api, signal), `api-keys-usage:${userId}`);
  const clock = useMemo(
    () => dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  const at = (iso: string) => `${clock.format(new Date(iso))} UTC`;
  const usage = resource.status === 'ready' ? resource.data : null;
  return (
    <Panel
      title={t('usageTitle')}
      headingId="api-keys-usage"
      testId="api-keys__usage"
      action={
        <button type="button" className="app-link" onClick={reload}>
          <Icon name="refresh" small />
          {t('usageRefresh')}
        </button>
      }
    >
      {resource.status === 'loading' && <Skel rows={1} label={t('usageLoading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      {usage?.state === 'counted' && (
        <>
          <Figures
            label={t('usageTitle')}
            items={[
              { label: t('usageUsed', { since: at(usage.since) }), value: num.count(usage.used) },
              { label: t('usageLimit'), value: num.count(usage.refillPerMinute) },
              { label: t('usageLeft'), value: num.count(usage.remaining) },
            ]}
          />
          <PLine>
            <time dateTime={usage.asOf}>{t('limitsAsOf', { at: at(usage.asOf) })}</time>
          </PLine>
        </>
      )}
      {usage?.state === 'none' && <Note name={t('usageNone')} />}
    </Panel>
  );
}
