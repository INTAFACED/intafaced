import { useState } from 'react';
import { useResource } from '../../shared/resource';
import { useMounted } from '../../shared/outside';
import { Button } from '@intafaced/ui/lit';
import { useSession } from '../session';
import { Details } from './catalogue-parts';
import type { AcademyAction } from './academy-action';
import { academyGrantCopy as copy } from './academy-grant-copy';
import { EmptyNote, FailureNote, Waiting } from './volt-parts';

export function AcademyGrantRecords({ action, titles }: { action: AcademyAction; titles: ReadonlyMap<string, string> }) {
  const { userId } = useSession();
  const { t, Copy, requestedLocale } = copy.useCopy();
  const context = action.readContext;
  const alive = useMounted(true);
  const current = () => alive.current && action.isCurrent();
  const [seen, setSeen] = useState({ context, reads: 0, limit: 50 });
  const fresh = seen.context !== context;
  const reads = fresh ? seen.reads + 1 : seen.reads;
  const limit = fresh ? 50 : seen.limit;
  if (fresh) setSeen({ context, reads, limit });
  const records = useResource(
    (signal) => action.grantApi.readRecords(limit, () => current() && !signal.aborted),
    `academy-grant-records:${userId}:${reads}:${limit}`,
  );
  const shown = current()
    ? {
        status: records.resource.status,
        limit,
        rows: records.resource.status === 'ready' ? records.resource.data : [],
        failure: records.resource.status === 'failed' ? records.resource.failure : null,
      }
    : null;
  const snapshot = action.snapshot;
  const proof = current() ? (snapshot.known?.grant ?? action.recorded) : null;
  const identity = (certId: string, reference: string) => (
    <Details
      items={[
        [t('certificate'), <span lang={titles.has(certId) ? 'und' : 'zxx'}>{titles.get(certId) ?? certId}</span>],
        [t('account'), <code lang="zxx">{userId}</code>],
        [t('reference'), <code lang="zxx">{reference}</code>],
      ]}
    />
  );
  if (!current()) return null;
  return (
    <div className="lt-stack" lang={requestedLocale}>
      <header>
        <h2>
          <Copy k="title" />
        </h2>
        <p className="lt-hint">
          <Copy k="subtitle" />
        </p>
      </header>
      {snapshot.status === 'grant' && !proof && (
        <section data-testid="academy-grant-original" aria-label={t('unknown')}>
          <h3>
            <Copy k="unknown" />
          </h3>
          {identity(snapshot.certId!, snapshot.marker.reference!)}
          <p>
            <Copy k="unknownBody" />
          </p>
          {action.noMatch && (
            <p className="lt-hint">
              <Copy k="noMatch" />
            </p>
          )}
          <Button tone="primary" onClick={() => void action.check()} disabled={action.busy}>
            <Copy k="check" />
          </Button>
          <a className="lt-link" href="/support">
            <Copy k="support" />
          </a>
        </section>
      )}
      {proof && (
        <section data-testid="academy-grant-original" aria-label={t('confirmed')}>
          <h3>
            <Copy k="confirmed" />
          </h3>
          {identity(proof.certId, proof.idempotencyKey)}
          <Details
            items={[
              [
                t('recordedAt'),
                <time lang="zxx" dateTime={proof.grantedAt}>
                  {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
                  {proof.grantedAt}
                </time>,
              ],
            ]}
          />
          <p>
            <Copy k="confirmedBody" />
          </p>
          <p className="lt-hint">
            <Copy k="xpUnknown" />
          </p>
          {snapshot.known && (
            <>
              <p>
                <Copy k="cleanup" />
              </p>
              <Button tone="primary" onClick={() => void action.cleanup(snapshot.known!)} disabled={action.busy}>
                <Copy k="cleanupAction" />
              </Button>
              <p className="lt-hint">
                <Copy k="cleanupOnly" />
              </p>
            </>
          )}
        </section>
      )}
      <section aria-label={t('records')} className="lt-stack">
        <div className="lt-actions">
          <h3>
            <Copy k="records" />
          </h3>
          <Button tone="secondary" onClick={records.reload} disabled={shown?.status === 'loading'}>
            <Copy k="refresh" />
          </Button>
        </div>
        {!shown || shown.status === 'loading' ? (
          <Waiting label={t('loading')} />
        ) : shown.status === 'failed' && shown.failure ? (
          <FailureNote result={shown.failure} retry={records.reload} />
        ) : (
          <>
            {!shown.rows.length && <EmptyNote title={t('empty')} />}
            {shown.rows.map((row) => (
              <article key={row.idempotencyKey}>
                <h4 lang={titles.has(row.certId) ? 'und' : 'zxx'}>{titles.get(row.certId) ?? row.certId}</h4>
                <time lang="zxx" dateTime={row.grantedAt}>
                  {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
                  {row.grantedAt}
                </time>
                <code lang="zxx">{row.idempotencyKey}</code>
              </article>
            ))}
            <p className="lt-hint">
              <Copy k="window" params={{ count: shown.rows.length, limit: shown.limit }} />
            </p>
            {shown.rows.length >= shown.limit && shown.limit < 200 ? (
              <Button tone="secondary" onClick={() => setSeen({ context, reads, limit: Math.min(200, shown.limit + 50) })}>
                <Copy k="larger" />
              </Button>
            ) : (
              shown.limit === 200 && (
                <p className="lt-hint">
                  <Copy k="cap" />
                </p>
              )
            )}
          </>
        )}
        <p className="lt-hint">
          <Copy k="boundary" />
        </p>
      </section>
    </div>
  );
}
