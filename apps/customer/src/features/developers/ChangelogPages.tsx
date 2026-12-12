import { useState, type Ref } from 'react';
import { Checkbox, Select } from '@intafaced/ui/lit';
import { useSession } from '../session';
import { liveCopy } from './developers-live-copy';
import { CHANGELOG_AREA_IDS, readChangelog, readUpcomingChanges, type ChangelogAreaId } from '../../shared/notify-reads';
import { useRead } from './use-read';
import { ReadFailed, ReadLoading } from './ReadState';
import { ChangelogList, UpcomingView } from './changelog-list/ChangelogList';

export function ChangelogPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const [area, setArea] = useState<ChangelogAreaId | null>(null);
  const [breaking, setBreaking] = useState(false);
  const { read, reload } = useRead(
    (signal) => readChangelog(api, { area, breaking }, requestedLocale, signal),
    [api, area, breaking, requestedLocale],
  );
  return (
    <section id="dev-changelog-part" className="lt-stack" data-testid="developers-changelog" aria-labelledby="dev-changelog">
      <h2 id="dev-changelog" ref={headingRef} tabIndex={-1}>
        {t('changelogTitle')}
      </h2>
      <p>{t('changelogLead')}</p>
      <div className="lt-actions">
        <Select
          label={t('filterArea')}
          value={area ?? ''}
          options={[
            { value: '', label: t('filterAll') },
            ...CHANGELOG_AREA_IDS.map((id) => ({ value: id, label: t(`area_${id}` as const) })),
          ]}
          onChange={(value) => setArea(value === '' ? null : (value as ChangelogAreaId))}
        />
        <Checkbox checked={breaking} onCheckedChange={setBreaking}>
          {t('filterBreaking')}
        </Checkbox>
        <a className="lt-link lt-link-alone" href="/developers/changelog/upcoming">
          {t('upcomingLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
      </div>
      {read.status === 'loading' ? (
        <ReadLoading rows={3} label={t('loading')} />
      ) : read.status === 'failed' ? (
        <ReadFailed title={t('loadFailed')} onRetry={reload} retryLabel={t('tryAgain')} />
      ) : (
        <ChangelogList entries={read.data} language={requestedLocale} unfiltered={area === null && !breaking} level={3} />
      )}
    </section>
  );
}

export function UpcomingPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readUpcomingChanges(api, requestedLocale, signal), [api, requestedLocale]);
  return (
    <section id="dev-upcoming-part" className="lt-stack" data-testid="developers-upcoming" aria-labelledby="dev-upcoming">
      <h2 id="dev-upcoming" ref={headingRef} tabIndex={-1}>
        {t('upcomingTitle')}
      </h2>
      <p>{t('upcomingLead')}</p>
      {read.status === 'loading' ? (
        <ReadLoading rows={3} label={t('loading')} />
      ) : read.status === 'failed' ? (
        <ReadFailed title={t('loadFailed')} onRetry={reload} retryLabel={t('tryAgain')} />
      ) : (
        <UpcomingView data={read.data} language={requestedLocale} first level={3} />
      )}
      <a className="lt-link lt-link-alone" href="/developers/changelog">
        {t('changelogBack')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
      </a>
    </section>
  );
}
