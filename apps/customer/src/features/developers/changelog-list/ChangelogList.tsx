import type { ChangelogEntry, UpcomingChanges } from '../../../shared/notify-reads';
import { FirstState } from '@intafaced/ui/lit/templates';
import { BookOpen, CalendarClock } from 'lucide-react';
import { liveCopy } from '../developers-live-copy';

function Items({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <p>
      <strong>{title}</strong>:{' '}
      {items.map((item, index) => (
        <span key={item}>
          {index === 0 ? '' : ', '}
          <code className="lt-mono">{item}</code>
        </span>
      ))}
    </p>
  );
}

type Level = 2 | 3;

export function ChangelogList({
  entries,
  language,
  unfiltered = false,
  level = 2,
}: {
  entries: readonly ChangelogEntry[];
  language?: string;
  unfiltered?: boolean;
  level?: Level;
}) {
  const Heading = `h${level}` as const;
  const Sub = `h${level + 1}` as 'h3' | 'h4';
  const { t } = liveCopy.useCopy();
  if (entries.length === 0 && unfiltered)
    return (
      <section role="status">
        <FirstState
          level={level}
          icon={<BookOpen size={24} />}
          title={t('changelogFirstTitle')}
          body={t('changelogFirstBody')}
          points={[t('changelogFirstArea'), t('changelogFirstBreaking'), t('changelogFirstMigration')]}
          action={{ label: t('changelogFirstAction'), href: '/developers' }}
        />
      </section>
    );
  if (entries.length === 0)
    return (
      <section className="lt-empty" role="status">
        <p className="lt-empty-body">{t('changelogNone')}</p>
      </section>
    );
  return (
    <>
      {entries.map((entry) => {
        const log = entry.changelog;
        return (
          <article
            className="lt-region"
            key={entry.id}
            data-breaking={log?.breaking ? 'true' : 'false'}
            {...(entry.language ? { lang: entry.language, 'data-language': entry.language } : {})}
          >
            <Heading className="lt-sheet-title">{entry.title}</Heading>
            {language && entry.language && entry.language !== language ? (
              <p className="lt-hint" lang={language} data-testid="changelog-not-in-language">
                {t('notInLanguage')}
              </p>
            ) : null}
            <p className="lt-hint">
              {log ? t(`area_${log.area}` as const) : t('areaNotSet')}
              {log?.breaking ? ` · ${t('breaking')}` : ''}
              {entry.publishedAt ? ` · ${entry.publishedAt.slice(0, 10)}` : ''}
              {log
                ? ` · ${t('addedOn', { date: log.addedOn ?? t('dateNotSet') })} · ${t('releaseOn', { date: log.releaseOn ?? t('dateNotSet') })}`
                : ''}
            </p>
            <p>{entry.body}</p>
            {log ? (
              <>
                <Items title={t('endpointsTitle')} items={log.endpoints} />
                <Items title={t('scopesTitle')} items={log.scopes} />
                <Items title={t('retiredTitle')} items={log.retired} />
                {log.before && log.after ? (
                  <div>
                    <Sub>{t('beforeTitle')}</Sub>
                    <pre className="lt-mono">{log.before}</pre>
                    <Sub>{t('afterTitle')}</Sub>
                    <pre className="lt-mono">{log.after}</pre>
                  </div>
                ) : null}
                {log.migrationNote ? (
                  <p>
                    <strong>{t('migrationTitle')}</strong>: {log.migrationNote}
                  </p>
                ) : null}
              </>
            ) : null}
          </article>
        );
      })}
    </>
  );
}

export function UpcomingView({
  data,
  language,
  first = false,
  level = 2,
}: {
  data: UpcomingChanges;
  language?: string;
  first?: boolean;
  level?: Level;
}) {
  const { t } = liveCopy.useCopy();
  const Heading = `h${level}` as const;
  return (
    <>
      {data.upcoming.length === 0 && first ? (
        <section role="status">
          <FirstState
            level={level}
            icon={<CalendarClock size={24} />}
            title={t('upcomingNone')}
            body={t('upcomingFirstBody')}
            action={{ label: t('upcomingFirstAction'), href: '/developers/changelog' }}
          />
        </section>
      ) : data.upcoming.length === 0 ? (
        <section className="lt-empty" role="status">
          <p className="lt-empty-body">{t('upcomingNone')}</p>
        </section>
      ) : (
        <ChangelogList entries={data.upcoming} language={language} level={level} />
      )}
      <section className="lt-region" aria-labelledby="up-retired">
        <Heading id="up-retired" className="lt-sheet-title">
          {t('retiredListTitle')}
        </Heading>
        {data.retired.length === 0 ? (
          <p>{t('retiredListNone')}</p>
        ) : (
          <table className="lt-table">
            <thead>
              <tr>
                <th scope="col">{t('colEndpoint')}</th>
                <th scope="col">{t('colEntry')}</th>
                <th scope="col">{t('colDate')}</th>
              </tr>
            </thead>
            <tbody>
              {data.retired.map((row) => (
                <tr key={row.endpoint}>
                  <th scope="row">
                    <code className="lt-mono">{row.endpoint}</code>
                  </th>
                  <td>{t('retiredBy', { title: row.title })}</td>
                  <td>{row.releaseOn ?? t('dateNotSet')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
