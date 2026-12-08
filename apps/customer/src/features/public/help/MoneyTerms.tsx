import { useMemo } from 'react';
import { useResource, type Resource } from '../../../shared/resource';
import { useSession } from '../../session';
import type { VenueStatus as Status } from '@intafaced/contracts/protocol-venue-account';
import { createVenueAccountApi, type VenueDepositRoute } from '../../protocol';
import { useVenueApi, type VenuePublicFees } from '../../trade';
import { FeesTestMark } from '../venue-fees-kit';
import { moneyTermsCopy } from './money-terms-copy';

/** The help article these terms belong to (svc-support's `PLATFORM_KB_SPINE`). */
export const MONEY_ARTICLE_ID = 'kb-deposit-withdraw-honest';

type T = ReturnType<typeof moneyTermsCopy.useCopy>['t'];
type Withdrawal = VenuePublicFees['value']['withdrawal'];

/** A venue decimal string with trailing zeros dropped (`5.000000` → `5`); never parsed into a number. */
const plain = (value: string) => (value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value);

/**
 * The venue's own deposit and withdrawal terms under the help article on them: network, smallest deposit,
 * fee and time, read from the venue now. A term the venue does not publish reads "not published by the venue".
 */
export function MoneyTerms() {
  const { api } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const venue = useVenueApi();
  const { resource: status } = useResource((signal) => account.status(signal), 'help-money-terms:status');
  const { resource: fees } = useResource((signal) => venue.publicFees(signal), 'help-money-terms:fees');
  return <MoneyTermsView status={status} fees={fees} />;
}

export function MoneyTermsView({ status, fees }: { status: Resource<Status>; fees: Resource<VenuePublicFees> }) {
  const { t } = moneyTermsCopy.useCopy();
  return (
    <section className="lt-stack" aria-labelledby="help-money-terms" data-testid="help-money-terms">
      <h2 id="help-money-terms">
        {t('title')} {status.status === 'ready' && 'test' in status.data ? <FeesTestMark test={status.data.test} /> : null}
      </h2>
      <p>{t('lead')}</p>
      <StatusBody status={status} fees={fees} t={t} />
    </section>
  );
}

function StatusBody({ status, fees, t }: { status: Resource<Status>; fees: Resource<VenuePublicFees>; t: T }) {
  if (status.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (status.status === 'failed')
    return (
      <p role="alert" data-terms="unread">
        {t('unread')}
      </p>
    );
  const data = status.data;
  if (!data.enabled) return <p data-terms="off">{t('off')}</p>;
  if (!data.available) return <p data-terms="down">{t('down')}</p>;
  return (
    <>
      <DepositTerms route={data.deposit ?? null} t={t} />
      <WithdrawTerms fees={fees} t={t} />
    </>
  );
}

function DepositTerms({ route, t }: { route: VenueDepositRoute | null; t: T }) {
  return (
    <section className="lt-stack" data-terms="deposit">
      <h3>{t('depositTitle')}</h3>
      {route === null ? (
        <p data-terms="no-route">{t('noRoute')}</p>
      ) : (
        <dl className="lt-kv">
          <div>
            <dt>{t('network')}</dt>
            <dd data-cell="network">{route.network ?? t('notPublished')}</dd>
          </div>
          <div>
            <dt>{t('asset')}</dt>
            <dd data-cell="asset">{route.asset}</dd>
          </div>
          <div>
            <dt>{t('minimum')}</dt>
            <dd data-cell="minimum">
              {route.minimum ? t('amount', { amount: plain(route.minimum), asset: route.asset }) : t('notPublished')}
            </dd>
          </div>
          <div>
            <dt>{t('depositFee')}</dt>
            <dd data-cell="deposit-fee">{t('depositFeeLine')}</dd>
          </div>
          <div>
            <dt>{t('depositTime')}</dt>
            <dd data-cell="deposit-time">
              {route.confirmations ? t('confirmations', { count: String(route.confirmations) }) : t('notPublished')}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function WithdrawTerms({ fees, t }: { fees: Resource<VenuePublicFees>; t: T }) {
  if (fees.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (fees.status === 'failed')
    return (
      <p role="alert" data-terms="fees-unread">
        {t('feesUnread')}
      </p>
    );
  const terms: Withdrawal = fees.data.value.withdrawal ?? null;
  const money = (figure: { known: true; value: string } | { known: false }, asset: string) =>
    figure.known ? t('amount', { amount: plain(figure.value), asset }) : t('notPublished');
  return (
    <section className="lt-stack" data-terms="withdraw">
      <h3>{t('withdrawTitle')}</h3>
      <dl className="lt-kv">
        <div>
          <dt>{t('withdrawFee')}</dt>
          <dd data-cell="withdraw-fee">{terms ? money(terms.fee, terms.asset) : t('notPublished')}</dd>
        </div>
        <div>
          <dt>{t('networkFee')}</dt>
          <dd data-cell="network-fee">{terms ? money(terms.networkFee, terms.asset) : t('notPublished')}</dd>
        </div>
        <div>
          <dt>{t('withdrawTime')}</dt>
          <dd data-cell="withdraw-time">
            {terms && terms.arrivalSeconds !== null
              ? t('arrival', { minutes: String(Math.max(1, Math.ceil(terms.arrivalSeconds / 60))) })
              : t('notPublished')}
          </dd>
        </div>
      </dl>
    </section>
  );
}
