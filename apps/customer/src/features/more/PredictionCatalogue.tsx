import type { Resource } from '../../shared/resource';
import { Button } from '../../shared/ui';
import { ServiceOffNotice } from '../../shared/service-off';
import { Read } from './common';
import { predictionCatalogueCopy } from './prediction-catalogue-copy';
import type { PublishedOutcome } from './prediction-catalogue';

export function PredictionCatalogue({
  resource,
  refresh,
  select,
}: {
  resource: Resource<PublishedOutcome[]>;
  refresh: () => void;
  select: (id: string) => void;
}) {
  const { Copy, t, languageFor, directionFor } = predictionCatalogueCopy.useCopy();
  return (
    <section className="prediction-catalogue" lang={languageFor('questions')} dir={directionFor('questions')}>
      <h2>
        <Copy k="questions" />
      </h2>
      <div className="prediction-catalogue-blocker" data-testid="prediction-blocker">
        <ServiceOffNotice code="owner.decision" action={t('publishAction')} role="note" />
        <p className="lt-muted">
          <Copy k="publishWhy" />
        </p>
      </div>
      <Read resource={resource} retry={refresh}>
        {(rows) =>
          rows.length === 0 ? (
            <div className="prediction-catalogue-status">
              <h3>
                <Copy k="empty" />
              </h3>
              <p className="lt-muted">
                <Copy k="emptyBody" />
              </p>
            </div>
          ) : (
            <div className="prediction-catalogue-records">
              {rows.map((m) => (
                <article key={m.id}>
                  <h3 lang="und" dir="auto">
                    {m.question}
                  </h3>
                  <p className="lt-muted">
                    <Copy k="closes" />{' '}
                    <time lang="und" dir="ltr" dateTime={m.closeAt}>
                      {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
                      {m.closeAt}
                    </time>
                  </p>
                  <p className="lt-muted">
                    <Copy k="source" />{' '}
                    <span lang="und" dir="auto">
                      {m.settlementSource}
                    </span>
                  </p>
                  <Button variant="secondary" aria-label={t('openEvent') + ': ' + m.question} onClick={() => select(m.id)}>
                    <Copy k="openEvent" />
                  </Button>
                </article>
              ))}
            </div>
          )
        }
      </Read>
      {resource.status === 'failed' ? (
        <p className="lt-muted">
          <Copy k="failedBody" />
        </p>
      ) : (
        <Button
          variant={resource.status === 'ready' && resource.data.length === 0 ? 'primary' : 'secondary'}
          className="prediction-catalogue-refresh"
          onClick={refresh}
          disabled={resource.status === 'loading'}
        >
          <Copy k="refresh" />
        </Button>
      )}
    </section>
  );
}
