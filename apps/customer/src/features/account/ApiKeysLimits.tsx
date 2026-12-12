import { useMemo } from 'react';
import { IDENTITY_API_RATE_TIERS } from '@intafaced/contracts/identity-api-rate-tiers-procedures';
import { Icon, Note, Panel, PLine, Row, Rows, Skel } from '@intafaced/ui/app';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { num } from '../../data/figures';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { apiKeysCopy as copy } from './api-keys-copy';
import { Failure } from './kit-parts';

// The Limits panel the drawing puts beside the keys (#15489): what a live key may call, read live from svc-identity's
// owner-set rate tiers. The venue's own order limits are not ours to state here: they are per market, on the desk.
export function ApiKeysLimits() {
  const { t, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_API_RATE_TIERS, undefined, { signal }),
    `api-rate-tiers:${userId}`,
  );
  const clock = useMemo(
    () => dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  const live = resource.status === 'ready' ? resource.data.tiers.find((tier) => tier.id === 'base') : undefined;
  return (
    <Panel title={t('limitsTitle')} headingId="api-keys-limits" testId="api-keys__limits">
      {resource.status === 'loading' && <Skel rows={1} label={t('limitsLoading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      {resource.status === 'ready' &&
        (live ? (
          <>
            <Rows>
              <li>
                <Row size="one" lead={<Icon name="clock" small />} name={t('limitsCalls')} value={num.count(live.refillPerMinute)} />
              </li>
            </Rows>
            <PLine>
              <time dateTime={resource.data.asOf}>{t('limitsAsOf', { at: `${clock.format(new Date(resource.data.asOf))} UTC` })}</time>{' '}
              <a className="app-link" href="/developers/rate-limits">
                {t('limitsMore')}
              </a>
            </PLine>
          </>
        ) : (
          <Note name={t('limitsUnset')} />
        ))}
    </Panel>
  );
}
