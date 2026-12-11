import { useState } from 'react';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Field } from '@intafaced/ui/lit';
import { Loading } from './kit-parts';
import { useSession } from '../session';
import { type ShareSurface as Surface } from '../public';
import { shareSheetCopy as copy } from './share-sheet-copy';
import { IDENTITY_AFFILIATES_SHARE_STATS, IDENTITY_AFFILIATES_SHARE_TAG } from '@intafaced/contracts/identity-affiliates-procedures';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

function shareTagHref(tag: string): string {
  return `${location.origin}/invite?tag=${encodeURIComponent(tag)}`;
}

export function ShareSheet({ surface = 'promotion' }: { surface?: Surface }) {
  const { userId } = useSession();
  return userId ? <OwnerShareSheet key={userId} surface={surface} /> : null;
}

function OwnerShareSheet({ surface }: { surface: Surface }) {
  const { api } = useSession();
  const { t, Copy } = copy.useCopy();
  const { resource, reload } = useResource((signal) => api.call(IDENTITY_AFFILIATES_SHARE_STATS, undefined, { signal }), 'share-stats');
  const [href, setHref] = useState<string | null>(null);
  const [refused, setRefused] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'shared' | 'sharedNative' | 'copyUnavailable' | null>(null);
  const noLink = resource.status === 'failed' && resource.failure.code === 'share.not_found';

  async function share() {
    setBusy(true);
    setRefused(null);
    setDone(null);
    const answer = await api.call(IDENTITY_AFFILIATES_SHARE_TAG, { surface });
    setBusy(false);
    if (!answer.ok) {
      setRefused(answer);
      return;
    }
    const next = shareTagHref(answer.data.tag);
    setHref(next);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ url: next, text: t('shareText') });
        setDone('sharedNative');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(next);
      setDone('shared');
    } catch {
      setDone('copyUnavailable');
    }
  }

  return (
    <section className="lt-stack" aria-label={t('title')}>
      <h2>
        <Copy k="title" />
      </h2>
      <p className="lt-hint">
        <Copy k="body" />
      </p>
      {noLink ? (
        <p role="status">
          <Copy k="noLink" />
        </p>
      ) : (
        <div className="lt-actions">
          <Button tone="primary" disabled={busy} onClick={() => void share()}>
            <Copy k="share" />
          </Button>
        </div>
      )}
      {href && <Field label={t(`link_${surface}`)} readOnly value={href} lang="zxx" />}
      {done && (
        <p role="status">
          <Copy k={done} />
        </p>
      )}
      {refused && (
        <div role="alert">
          <p>
            <Copy k={refused.code === 'share.key_unset' ? 'keyUnset' : refused.code === 'share.not_found' ? 'noLink' : 'refused'} />
          </p>
          {refused.code && (
            <p lang="zxx">
              {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
              HTTP {refused.status} · {refused.code}
            </p>
          )}
        </div>
      )}
      <h3>
        <Copy k="visits" />
      </h3>
      {resource.status === 'loading' ? (
        <Loading />
      ) : resource.status === 'ready' ? (
        <dl aria-label={t('visits')}>
          {resource.data.surfaces.map((row) => (
            <div className="lt-actions" key={row.surface} data-testid={`share-visits-${row.surface}`}>
              <dt>{t(`surface_${row.surface}`)}</dt>
              <dd>
                <strong lang="zxx">{row.visits}</strong>
              </dd>
            </div>
          ))}
        </dl>
      ) : noLink ? (
        <p className="lt-hint" data-testid="share-visits-none">
          <Copy k="visitsNoLink" />
        </p>
      ) : (
        <p role="alert">
          {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
          <Copy k="statsFailed" /> {resource.failure.code && <span lang="zxx">{resource.failure.code}</span>}
        </p>
      )}
      <Button tone="secondary" onClick={reload}>
        <Copy k="refresh" />
      </Button>
    </section>
  );
}
