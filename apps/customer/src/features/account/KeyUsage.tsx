import { keyUsageOutputSchema, type KeyUsageOutput } from '@intafaced/contracts/api-rate-limits';
import { Key, Lines, Panel, PFoot, PLine } from '@intafaced/ui/app';
import { dates } from '../../data';
import type { ApiClient, ApiResult } from '../../shared/api';
import { defineCopy } from '../../shared/i18n';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { Failure, Loading } from './kit-parts';

const keyUsageCopy = defineCopy('api-key-usage', {
  title: 'Usage',
  lead: 'What this key spent from its rate limit, as the server counted it. Reading this costs the key nothing.',
  used: 'Used',
  usedTail: 'tokens since {since}',
  refused: 'Refused (429)',
  refusedValue: '{count} calls',
  remaining: 'Remaining',
  remainingTail: 'of {burst} tokens',
  limits: 'Limits',
  refill: 'Refill',
  refillValue: '{count} a minute',
  none: 'No calls of this key counted yet. Used 0; the full burst remains.',
  asOf: 'As of {at}',
  refresh: 'Refresh usage',
  loading: 'Reading usage…',
  limitsLink: 'How rate limits work',
});

export const readKeyUsage = (api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<KeyUsageOutput>> =>
  api.plain('edge', `/rate-limits/keys/${encodeURIComponent(keyId)}/usage`, keyUsageOutputSchema, { signal });

export function KeyUsage({ keyId }: { keyId: string }) {
  const { t } = keyUsageCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readKeyUsage(api, keyId, signal), `key-usage:${userId}:${keyId}`);
  const at = (iso: string) => dates.stamp(iso, timeZone);
  const usage = resource.status === 'ready' ? resource.data : null;
  return (
    <Panel title={t('title')} headingId="api-key-usage" testId="security__card">
      <PLine>{t('lead')}</PLine>
      {resource.status === 'loading' && <Loading label={t('loading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      <div role="region" aria-label={t('limits')}>
        {usage?.state === 'counted' && (
          <Lines
            lines={[
              {
                label: t('used'),
                value: (
                  <span data-testid="api-keys__used">
                    <span data-testid="api-keys__limit-used">{usage.used}</span> {t('usedTail', { since: at(usage.since) })}
                  </span>
                ),
              },
              {
                label: t('remaining'),
                value: (
                  <span data-testid="api-keys__remaining">
                    <span data-testid="api-keys__limit-remaining">{usage.remaining}</span> {t('remainingTail', { burst: usage.burst })}
                  </span>
                ),
              },
              { label: t('refused'), value: <span data-testid="api-keys__refused">{t('refusedValue', { count: usage.refused })}</span> },
              { label: t('refill'), value: t('refillValue', { count: usage.refillPerMinute }) },
            ]}
          />
        )}
        {usage?.state === 'none' && (
          <PLine>
            <span data-testid="api-keys__usage-none">{t('none')}</span>
          </PLine>
        )}
        {usage && (
          <PLine>
            <span data-testid="api-keys__usage-as-of">
              <span data-testid="api-keys__limits-as-of">
                <time dateTime={usage.asOf}>{t('asOf', { at: dates.stamp(usage.asOf, timeZone, Date.now(), true) })}</time>
              </span>
            </span>
          </PLine>
        )}
      </div>
      <PFoot>
        <Key variant="grey" onClick={reload} disabled={resource.status === 'loading'}>
          {t('refresh')}
        </Key>
        <a className="app-link" href="/developers/rate-limits">
          {t('limitsLink')}
        </a>
      </PFoot>
    </Panel>
  );
}
