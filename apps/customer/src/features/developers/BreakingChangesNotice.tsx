import { Fail, Icon, Key, PanelLink, PFoot, PLine, Row, Rows } from '@intafaced/ui/app';
import { readUpcomingChanges, type ChangelogEntry, type UpcomingChanges } from '../../shared/notify-reads';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { liveCopy } from './developers-live-copy';

export function BreakingChangesNotice() {
  const { t, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const { resource, reload } = useResource(
    (signal) => readUpcomingChanges(api, requestedLocale, signal),
    `notice-upcoming-changes:${requestedLocale}`,
  );
  if (resource.status === 'loading') return null;
  if (resource.status === 'ready' && resource.data.upcoming.length === 0 && resource.data.retired.length === 0) return null;
  return (
    <section aria-labelledby="notice-breaking" data-testid="breaking-changes">
      <h3 id="notice-breaking" className="app-pline">
        {t('upcomingTitle')}
      </h3>
      {resource.status === 'failed' ? (
        <Fail
          icon="refresh"
          name={t('loadFailed')}
          action={
            <Key variant="grey" onClick={reload}>
              {t('tryAgain')}
            </Key>
          }
        />
      ) : (
        <>
          <Upcoming entries={resource.data.upcoming} language={requestedLocale} />
          <Retired rows={resource.data.retired} />
        </>
      )}
      <PFoot>
        <PanelLink href="/developers/changelog">{t('changelogBack')}</PanelLink>
      </PFoot>
    </section>
  );
}

function Upcoming({ entries, language }: { entries: readonly ChangelogEntry[]; language: string }) {
  const { t } = liveCopy.useCopy();
  if (entries.length === 0) return <PLine>{t('upcomingNone')}</PLine>;
  return (
    <Rows label={t('upcomingTitle')}>
      {entries.map((entry) => {
        const log = entry.changelog;
        return (
          <li key={entry.id}>
            <article data-breaking={log?.breaking ? 'true' : 'false'} lang={entry.language}>
              <Row
                lead={<Icon name="alert" small />}
                name={
                  <span role="heading" aria-level={4}>
                    {entry.title}
                  </span>
                }
                sub={[
                  log ? t(`area_${log.area}` as const) : t('areaNotSet'),
                  ...(log?.breaking ? [t('breaking')] : []),
                  t('releaseOn', { date: log?.releaseOn ?? t('dateNotSet') }),
                ].join(' · ')}
                href="/developers/changelog/upcoming"
                chevron
              />
              {entry.language && entry.language !== language ? <PLine>{t('notInLanguage')}</PLine> : null}
              <PLine>{entry.body}</PLine>
              {log?.migrationNote ? (
                <PLine>
                  {t('migrationTitle')}: {log.migrationNote}
                </PLine>
              ) : null}
            </article>
          </li>
        );
      })}
    </Rows>
  );
}

function Retired({ rows }: { rows: UpcomingChanges['retired'] }) {
  const { t } = liveCopy.useCopy();
  return (
    <>
      <h3 id="notice-retired" className="app-pline">
        {t('retiredListTitle')}
      </h3>
      {rows.length === 0 ? (
        <PLine>{t('retiredListNone')}</PLine>
      ) : (
        <ul className="app-rows" aria-labelledby="notice-retired">
          {rows.map((row) => (
            <li key={row.endpoint}>
              <Row
                lead={<Icon name="code" small />}
                name={row.endpoint}
                sub={`${t('retiredBy', { title: row.title })} · ${t('releaseOn', { date: row.releaseOn ?? t('dateNotSet') })}`}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
