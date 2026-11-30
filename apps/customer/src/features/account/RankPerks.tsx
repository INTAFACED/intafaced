import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { currentReturnLocation } from '../../app/location';
import { authoredRefusal, callAs, type ApiClient, type ApiResult } from '../../shared/api';
import { IDENTITY_RANK_GET, IDENTITY_RANK_PERKS } from '@intafaced/contracts/identity-rank-procedures';
import type { Resource } from '../../shared/resource';
import { Button } from '@intafaced/ui/lit';
import { Loading } from './kit-parts';
import { uiCopy, uiMessage } from '../../shared/ui-copy';
import { useSession, type Session } from '../session';
import { stamp } from '../../screens/money/time';
import { usePreferences } from '../../shared/preferences';
import { accountPerks, formatXp, rankForOwner, type AccountPerks, type AccountRank } from './rank-perks-api';
import { rankPerksCopy as copy } from './rank-perks-copy';

type ReadContext = { api: ApiClient; owner: string | null; session: Session | null; href: string; departure: number };

type AccountRead<T> = (api: ApiClient, signal: AbortSignal) => Promise<ApiResult<T>>;

const readPerks: AccountRead<AccountPerks> = (api, signal) => callAs(api, IDENTITY_RANK_PERKS, undefined, accountPerks, { signal });

function useAccountRead<T>(context: ReadContext, read: AccountRead<T>, isCurrent: (context: ReadContext) => boolean) {
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState<{ context: ReadContext; revision: number; resource: Resource<T> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (isCurrent(context)) {
      void read(context.api, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted && isCurrent(context))
            setAnswer({
              context,
              revision,
              resource: result.ok ? { status: 'ready', data: result.data } : { status: 'failed', failure: result },
            });
        },
        () => {
          if (!controller.signal.aborted && isCurrent(context))
            setAnswer({ context, revision, resource: { status: 'failed', failure: authoredRefusal('error', { key: 'loadFailed' }) } });
        },
      );
    }
    return () => controller.abort();
  }, [context, revision, read, isCurrent]);
  const resource: Resource<T> =
    answer?.context === context && answer.revision === revision && isCurrent(context) ? answer.resource : { status: 'loading' };
  return {
    resource,
    reload: () => {
      if (isCurrent(context)) setRevision((value) => value + 1);
    },
  };
}

export function RankPerks() {
  const { api, userId: owner, session } = useSession();
  const { t, Copy, requestedLocale } = copy.useCopy();
  const { timeZone } = usePreferences();
  const id = useId();
  const [location, setLocation] = useState(() => ({ href: currentReturnLocation(), departure: 0 }));
  const observed = useRef(location);
  const current = useRef({ api, owner, session });
  current.current = { api, owner, session };
  // Observed departures invalidate even an A→B→A sequence batched into one render.
  useEffect(() => {
    function observe() {
      const href = currentReturnLocation();
      if (href !== observed.current.href) {
        observed.current = { href, departure: observed.current.departure + 1 };
        setLocation(observed.current);
      }
    }
    window.addEventListener('popstate', observe);
    window.addEventListener('hashchange', observe);
    observe();
    return () => {
      window.removeEventListener('popstate', observe);
      window.removeEventListener('hashchange', observe);
    };
  }, []);
  const context = useMemo(() => ({ api, owner, session, ...location }), [api, owner, session, location]);
  const isCurrent = useCallback(
    (original: ReadContext) =>
      original.owner !== null &&
      original.session !== null &&
      current.current.api === original.api &&
      current.current.owner === original.owner &&
      current.current.session === original.session &&
      original.api.canWrite() &&
      observed.current.departure === original.departure &&
      observed.current.href === original.href &&
      currentReturnLocation() === original.href,
    [],
  );
  const readRank = useMemo<AccountRead<AccountRank>>(
    () => (api, signal) => callAs(api, IDENTITY_RANK_GET, undefined, rankForOwner(owner ?? ''), { signal }),
    [owner],
  );
  const rank = useAccountRead(context, readRank, isCurrent);
  const perks = useAccountRead(context, readPerks, isCurrent);
  if (!owner || !session) return null;

  function failed<T>(resource: Resource<T>, half: 'rank' | 'perks', retry: () => void) {
    if (resource.status !== 'failed') return null;
    const failure = resource.failure;
    return (
      <div className="lt-refusal" data-testid="rank-perks__failure" role="status">
        <h3 className="lt-refusal-title">
          <Copy k={half === 'rank' ? 'failedRank' : 'failedPerks'} />
        </h3>
        <p
          className="lt-refusal-body"
          lang={failure.messageCopy ? uiCopy.forLocale(requestedLocale).languageFor(failure.messageCopy.key) : 'und'}
        >
          {failure.messageCopy ? uiMessage(failure.messageCopy, requestedLocale) : failure.message}
        </p>
        {failure.reason === 'unauthorized' ? (
          <a
            className="lt-link"
            href={`/login?redirect=${encodeURIComponent(currentReturnLocation())}`}
            onClick={(event) => {
              event.currentTarget.href = `/login?redirect=${encodeURIComponent(currentReturnLocation())}`;
            }}
          >
            <Copy k="signIn" />
          </a>
        ) : (
          <Button tone="secondary" onClick={retry}>
            <Copy k={half === 'rank' ? 'retryRank' : 'retryPerks'} />
          </Button>
        )}
      </div>
    );
  }
  const value = rank.resource.status === 'ready' ? rank.resource.data : null;
  const benefit = perks.resource.status === 'ready' ? perks.resource.data : null;
  return (
    <section id="rank-perks" data-testid="rank-perks" aria-label={t('title')}>
      <section data-testid="rank-perks__rank" aria-labelledby={`${id}-rank`}>
        <header className="lt-title-row">
          <h2 id={`${id}-rank`}>
            <Copy k="rank" />
          </h2>
          <Button tone="secondary" disabled={rank.resource.status === 'loading'} onClick={rank.reload}>
            <Copy k="refreshRank" />
          </Button>
        </header>
        {rank.resource.status === 'loading' && <Loading label={<Copy k="loadingRank" />} />}
        {failed(rank.resource, 'rank', rank.reload)}
        {value && (
          <>
            {/* J-academy-05 finds the rank and the perks by these test ids. */}
            <p data-testid="rank-perks__number">
              <Copy k="rankValue" params={{ count: value.rank }} />
            </p>
            <dl>
              {(['xp', 'seasonXp', 'nextRankAt'] as const).map((field) => (
                <div key={field}>
                  <dt>
                    <Copy k={field === 'xp' ? 'xp' : field === 'seasonXp' ? 'season' : 'remaining'} />
                  </dt>
                  <dd lang={requestedLocale}>{value[field] === null ? <Copy k="highest" /> : formatXp(value[field], requestedLocale)}</dd>
                </div>
              ))}
            </dl>
            <p className="lt-hint">
              <Copy k="updated" />{' '}
              <time dateTime={value.updatedAt} lang={requestedLocale}>
                {stamp(value.updatedAt, timeZone)}
              </time>
            </p>
          </>
        )}
      </section>
      <section data-testid="rank-perks__perks" aria-labelledby={`${id}-perks`}>
        <header className="lt-title-row">
          <h2 id={`${id}-perks`}>
            <Copy k="perks" />
          </h2>
          <Button tone="secondary" disabled={perks.resource.status === 'loading'} onClick={perks.reload}>
            <Copy k="refreshPerks" />
          </Button>
        </header>
        <p className="lt-hint">
          <Copy k="separate" />
        </p>
        {perks.resource.status === 'loading' && <Loading label={<Copy k="loadingPerks" />} />}
        {failed(perks.resource, 'perks', perks.reload)}
        {benefit && (
          <dl data-testid="rank-perks__rows">
            <div>
              <dt>
                <Copy k="fee" />
              </dt>
              <dd>
                <Copy k="bps" params={{ count: benefit.feeDiscountBps / 100 }} />
              </dd>
            </div>
          </dl>
        )}
        <p className="lt-hint">
          <Copy k="boundary" />
        </p>
      </section>
    </section>
  );
}
