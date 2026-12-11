// volt-room: /checkuser
import { Fragment } from 'react';
import { Button, EmptyState } from '@intafaced/ui/lit';
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { useResource } from '../../../shared/resource';
import { payCopy } from '../copy';
import { P2PTabs } from '../p2p-tabs';
import type { PersonalPayApi } from '../pay-api';
import { counterpartyCopy } from '../p2p-counterparty-copy';
import { ordinaryClick, p2pReturn, useCurrentNavigation } from '../p2p-return';
import { id, type Reputation } from '../schemas';
import { CompletionRatesByPeriod } from '../personal/completion-rates-view';
import { ContactActions } from '../personal/ContactActions';
import { MethodsLoad } from '../personal/methods-parts';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { numberFormatter } from '@intafaced/i18n/display';

export function CounterpartyRoom({
  pay,
  counterparty,
  returnTo,
}: {
  pay: PersonalPayApi;
  counterparty: string | null;
  returnTo: string | null;
}) {
  const inspection = p2pReturn(returnTo);
  const mine = inspection.href.split(/[?#]/)[0] === '/uc/ad';
  const current = mine
    ? '/uc/ad'
    : inspection.kind === 'offer' || inspection.kind === 'offers'
      ? '/p2p'
      : inspection.kind === 'order' || inspection.kind === 'orders'
        ? '/uc/order'
        : '';
  const known = counterparty !== null && id.safeParse(counterparty).success;
  return (
    <MonitorTemplate
      title={payCopy.t('counterparty')}
      state={{ kind: 'ready' }}
      figures={[]}
      section={<P2PTabs current={current} />}
      panels={
        known ? (
          <P2PCounterparty pay={pay} userId={counterparty} returnTo={returnTo} />
        ) : (
          <EmptyState
            title={p2pDepth.t('cpPickTitle')}
            body={p2pDepth.t('cpPickBody')}
            action={
              <div className="lt-actions">
                <a className="lt-button lt-button-primary" href="/p2p">
                  {p2pDepth.t('cpPickOffers')}
                </a>
                <a className="lt-button lt-button-secondary" href="/uc/order">
                  {p2pDepth.t('cpPickOrders')}
                </a>
              </div>
            }
          />
        )
      }
    />
  );
}

export function CounterpartyName({ resource }: { resource: ReturnType<typeof useResource<Reputation>>['resource'] }) {
  const { t } = counterpartyCopy.useCopy();
  if (resource.status === 'loading') return null;
  const handle = resource.status === 'ready' ? resource.data.handle : null;
  return (
    <p className="lt-wrap" data-testid="counterparty-name">
      {handle ? (
        <span lang="zxx">{`@${handle}`}</span>
      ) : resource.status === 'ready' && resource.data.profile?.status === 'absent' ? (
        <>
          <span aria-hidden="true">—</span> <small className="lt-hint">{p2pDepth.t('traderNoHandle')}</small>
        </>
      ) : (
        t('member')
      )}
    </p>
  );
}

export function CounterpartyMetrics({ data }: { data: Reputation }) {
  const { Copy, requestedLocale } = counterpartyCopy.useCopy();
  const count = numberFormatter({ maximumFractionDigits: 0 }, requestedLocale);
  const percent = numberFormatter({ style: 'percent', maximumFractionDigits: 2 }, requestedLocale);
  const noTrades = data.tradesTotal === 0;
  const noFinished = data.completed + data.cancelled === 0;
  const noReleases = data.completed === 0;
  return (
    <div className="lt-figures" data-count={2}>
      <div className="lt-figure-cell">
        <h3>
          <Copy k="completion" />
        </h3>
        <strong data-counterparty-metric="completion" lang={requestedLocale}>
          {noFinished ? '—' : percent.format(data.completionRate)}
        </strong>
        <p className="lt-hint">
          {noFinished ? (
            <Copy k={noTrades ? 'noTradesYet' : 'noFinishedYet'} />
          ) : (
            <Copy k="completedBasis" params={{ completed: count.format(data.completed), total: count.format(data.tradesTotal) }} />
          )}
        </p>
      </div>
      <div className="lt-figure-cell">
        <h3>
          <Copy k="average" />
        </h3>
        <strong data-counterparty-metric="average">
          {noReleases ? (
            '—'
          ) : (
            <>
              <span lang={requestedLocale}>
                {count.formatToParts(data.avgReleaseSecs).map((part, index) => (
                  <Fragment key={index}>
                    {part.value}
                    {part.type === 'group' && <wbr />}
                  </Fragment>
                ))}
              </span>
              <Copy k="secondsUnit" />
            </>
          )}
        </strong>
        {noReleases ? (
          <p className="lt-hint">
            <Copy k={noTrades ? 'noTradesYet' : noFinished ? 'noFinishedYet' : 'noReleasesYet'} />
          </p>
        ) : (
          <>
            <p className="lt-hint">
              <Copy k="timingBasis" />
            </p>
            {data.avgReleaseSecs === 0 && (
              <p className="lt-hint">
                <Copy k="zeroTiming" />
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const badgeKeys = { 'first-trade': 'first', reliable: 'reliable', 'fast-release': 'fast', spotless: 'spotless' } as const;

function P2PCounterparty({ pay, userId, returnTo }: { pay: PersonalPayApi; userId: string; returnTo: string | null }) {
  const { Copy, t, requestedLocale, languageFor, directionFor } = counterpartyCopy.useCopy();
  const reputation = useResource((signal) => pay.reputation(userId, signal), `pay:reputation:${userId}`);
  const destination = p2pReturn(returnTo);
  const current = useCurrentNavigation();
  const count = numberFormatter({ maximumFractionDigits: 0 }, requestedLocale);
  const back = { offer: 'backOffer', order: 'backOrder', offers: 'backOffers', orders: 'backOrders' } as const;
  return (
    <div className="lt-stack" data-testid="counterparty-page" lang={languageFor('record')} dir={directionFor('record')}>
      <a
        className="lt-link"
        data-testid="counterparty-return"
        href={destination.href}
        onClick={(event) => {
          if (!ordinaryClick(event)) return;
          event.preventDefault();
          if (!current()) return;
          navigate(destination.href);
        }}
      >
        <Copy k={back[destination.kind]} />
      </a>
      <section data-testid="pay-section" className="lt-stack">
        <h2>{t('record')}</h2>
        <CounterpartyName resource={reputation.resource} />
        <MethodsLoad resource={reputation.resource} retry={reputation.reload}>
          {(data) => (
            <div className="lt-grid lt-grid-main-side">
              <div className="lt-col-main lt-stack">
                <CounterpartyMetrics data={data} />
                <CompletionRatesByPeriod data={data} />
                <dl className="lt-kv">
                  <div>
                    <dt>{t('cancelled')}</dt>
                    <dd>
                      <span data-counterparty-metric="cancelled" lang={requestedLocale}>
                        {count.format(data.cancelled)}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('disputed')}</dt>
                    <dd>
                      <span data-counterparty-metric="disputed" lang={requestedLocale}>
                        {count.format(data.disputed)}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('lost')}</dt>
                    <dd>
                      <span data-counterparty-metric="lost" lang={requestedLocale}>
                        {count.format(data.disputesLost)}
                      </span>
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="lt-col-side lt-stack">
                <h3>
                  <Copy k="programme" />
                </h3>
                <p>
                  <Copy k={data.merchant === null ? 'unavailable' : data.merchant ? 'approved' : 'notApproved'} />
                </p>
                <h3>
                  <Copy k="badges" />
                </h3>
                {data.badges.length ? (
                  <ul className="lt-rows">
                    {data.badges.map((badge, index) => (
                      <li key={`${badge}:${index}`}>
                        {Object.hasOwn(badgeKeys, badge) ? (
                          <Copy k={badgeKeys[badge as keyof typeof badgeKeys]} />
                        ) : (
                          <span lang="zxx">{badge}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    <Copy k="none" />
                  </p>
                )}
                <p className="lt-hint">
                  <Copy k="limits" />
                </p>
              </div>
            </div>
          )}
        </MethodsLoad>
        {reputation.resource.status === 'ready' && (
          <Button tone="secondary" onClick={reputation.reload}>
            <Copy k="refresh" />
          </Button>
        )}
        <div className="lt-actions" data-testid="counterparty-actions">
          <a className="lt-button lt-button-secondary" href={`/p2p?makerId=${encodeURIComponent(userId)}`}>
            {p2pDepth.t('cpTheirOffers')}
          </a>
        </div>
        <ContactActions pay={pay} peerId={userId} />
      </section>
    </div>
  );
}
