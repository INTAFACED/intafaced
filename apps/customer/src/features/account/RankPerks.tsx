import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { IDENTITY_RANK_GET, IDENTITY_RANK_PERKS } from '@intafaced/contracts/identity-rank-procedures';
import { Key, Lines, Panel, PLine } from '@intafaced/ui/app';
import { currentReturnLocation } from '../../app/location';
import { dates } from '../../data';
import { callAs, type ApiClient, type ApiResult } from '../../shared/api';
import { useEventListener } from '../../shared/outside';
import { usePreferences } from '../../shared/preferences';
import { held, useResource, type Resource } from '../../shared/resource';
import { uiCopy, uiMessage } from '../../shared/ui-copy';
import { useSession, type Session } from '../session';
import { Loading } from '../../shared/app-feedback';
import { accountPerks, formatXp, rankForOwner, type AccountPerks, type AccountRank } from './rank-perks-api';
import { rankPerksCopy as copy } from './rank-perks-copy';

type ReadContext = { api: ApiClient; owner: string | null; session: Session | null; href: string; departure: number };

type AccountRead<T> = (api: ApiClient, signal: AbortSignal) => Promise<ApiResult<T>>;

const readPerks: AccountRead<AccountPerks> = (api, signal) => callAs(api, IDENTITY_RANK_PERKS, undefined, accountPerks, { signal });

const contextIds = new WeakMap<ReadContext, number>();
let nextContextId = 0;
function contextKey(context: ReadContext): number {
  let id = contextIds.get(context);
  if (id === undefined) {
    id = ++nextContextId;
    contextIds.set(context, id);
  }
  return id;
}

function useAccountRead<T>(name: string, context: ReadContext, read: AccountRead<T>, isCurrent: (context: ReadContext) => boolean) {
  const { resource, reload } = useResource(
    (signal) => (isCurrent(context) ? read(context.api, signal) : held<T>()),
    `rank-perks:${name}:${contextKey(context)}`,
  );
  return {
    resource: isCurrent(context) ? resource : ({ status: 'loading' } as Resource<T>),
    reload: () => {
      if (isCurrent(context)) reload();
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
  function observe() {
    const href = currentReturnLocation();
    if (href !== observed.current.href) {
      observed.current = { href, departure: observed.current.departure + 1 };
      setLocation(observed.current);
    }
  }
  useEventListener(window, 'popstate', observe);
  useEventListener(window, 'hashchange', observe);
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
  const rank = useAccountRead('rank', context, readRank, isCurrent);
  const perks = useAccountRead('perks', context, readPerks, isCurrent);
  if (!owner || !session) return null;

  function failed<T>(resource: Resource<T>, half: 'rank' | 'perks', retry: () => void) {
    if (resource.status !== 'failed') return null;
    const failure = resource.failure;
    return (
      <div className="app-refusal" data-testid="rank-perks__failure" role="status">
        <h3 className="app-head">
          <Copy k={half === 'rank' ? 'failedRank' : 'failedPerks'} />
        </h3>
        <p lang={failure.messageCopy ? uiCopy.forLocale(requestedLocale).languageFor(failure.messageCopy.key) : 'und'}>
          {failure.messageCopy ? uiMessage(failure.messageCopy, requestedLocale) : failure.message}
        </p>
        {failure.reason === 'unauthorized' ? (
          <a
            className="app-link"
            href={`/login?redirect=${encodeURIComponent(currentReturnLocation())}`}
            onClick={(event) => {
              event.currentTarget.href = `/login?redirect=${encodeURIComponent(currentReturnLocation())}`;
            }}
          >
            <Copy k="signIn" />
          </a>
        ) : (
          <Key variant="grey" onClick={retry}>
            <Copy k={half === 'rank' ? 'retryRank' : 'retryPerks'} />
          </Key>
        )}
      </div>
    );
  }
  const value = rank.resource.status === 'ready' ? rank.resource.data : null;
  const benefit = perks.resource.status === 'ready' ? perks.resource.data : null;
  return (
    <section id="rank-perks" className="app-stack app-stack--col" data-testid="rank-perks" aria-label={t('title')}>
      <Panel
        title={<Copy k="rank" />}
        headingId={`${id}-rank`}
        testId="rank-perks__rank"
        action={
          <Key variant="quiet" disabled={rank.resource.status === 'loading'} onClick={rank.reload}>
            <Copy k="refreshRank" />
          </Key>
        }
      >
        {rank.resource.status === 'loading' && <Loading label={<Copy k="loadingRank" />} />}
        {failed(rank.resource, 'rank', rank.reload)}
        {value && (
          <>
            <PLine>
              <strong className="app-head app-t1" data-testid="rank-perks__number">
                <Copy k="rankValue" params={{ count: value.rank }} />
              </strong>
            </PLine>
            <Lines
              lines={(['xp', 'seasonXp', 'nextRankAt'] as const).map((field) => ({
                label: t(field === 'xp' ? 'xp' : field === 'seasonXp' ? 'season' : 'remaining'),
                value: (
                  <span className="app-num" lang={requestedLocale}>
                    {value[field] === null ? <Copy k="highest" /> : formatXp(value[field], requestedLocale)}
                  </span>
                ),
              }))}
            />
            <PLine ruled>
              <Copy k="updated" />{' '}
              <time dateTime={value.updatedAt} lang={requestedLocale}>
                {dates.stamp(value.updatedAt, timeZone)}
              </time>
            </PLine>
          </>
        )}
      </Panel>
      <Panel
        title={<Copy k="perks" />}
        headingId={`${id}-perks`}
        testId="rank-perks__perks"
        action={
          <Key variant="quiet" disabled={perks.resource.status === 'loading'} onClick={perks.reload}>
            <Copy k="refreshPerks" />
          </Key>
        }
      >
        <PLine>
          <Copy k="separate" />
        </PLine>
        {perks.resource.status === 'loading' && <Loading label={<Copy k="loadingPerks" />} />}
        {failed(perks.resource, 'perks', perks.reload)}
        {benefit && (
          <dl className="app-lines" data-testid="rank-perks__rows">
            <div>
              <dt>
                <Copy k="fee" />
              </dt>
              <dd className="app-num">
                <Copy k="bps" params={{ count: benefit.feeDiscountBps / 100 }} />
              </dd>
            </div>
          </dl>
        )}
        <PLine ruled>
          <Copy k="boundary" />
        </PLine>
      </Panel>
    </section>
  );
}
