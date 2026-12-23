import { coinName } from '@intafaced/contracts/coin-name';
import { useMemo, type ReactNode } from 'react';
import { Lines } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-money.css';
import '@intafaced/ui/app/parts-wayin.css';
import { num } from '../../../data/figures';
import { useResource, type Resource } from '../../../shared/resource';
import { useSession } from '../../session';
import type { VenueStatus as Status } from '@intafaced/contracts/protocol-venue-account';
import { createVenueAccountApi, depositCoin, type VenueDepositRoute } from '../../protocol';
import { useVenueApi, type VenuePublicFees } from '../../trade';
import { FeesTestMark } from '../venue-fees-kit';
import { moneyTermsCopy } from './money-terms-copy';

export const MONEY_ARTICLE_ID = 'kb-deposit-withdraw-honest';

type T = ReturnType<typeof moneyTermsCopy.useCopy>['t'];
type Withdrawal = VenuePublicFees['value']['withdrawal'];

export function MoneyTerms() {
  const { api } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const venue = useVenueApi();
  const { resource: status } = useResource((signal) => account.status(signal), 'help-money-terms:status');
  const { resource: fees } = useResource((signal) => venue.publicFees(signal), 'help-money-terms:fees');
  return <MoneyTermsView status={status} fees={fees} />;
}

function MoneyTermsView({ status, fees }: { status: Resource<Status>; fees: Resource<VenuePublicFees> }) {
  const { t } = moneyTermsCopy.useCopy();
  return (
    <section data-system="app" className="app-article__words" aria-labelledby="help-money-terms" data-testid="help-money-terms">
      <h2 id="help-money-terms" className="app-head">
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

function Terms({
  name,
  title,
  lines,
}: {
  name: string;
  title: string;
  lines: readonly { cell: string; label: string; value: ReactNode }[];
}) {
  return (
    <section data-terms={name} className="app-article__words">
      <h3 className="app-head">{title}</h3>
      <div className="app-box">
        <Lines lines={lines.map(({ cell, label, value }) => ({ label, value: <span data-cell={cell}>{value}</span> }))} />
      </div>
    </section>
  );
}

function DepositTerms({ route, t }: { route: VenueDepositRoute | null; t: T }) {
  if (route === null)
    return (
      <section data-terms="deposit" className="app-article__words">
        <h3 className="app-head">{t('depositTitle')}</h3>
        <p data-terms="no-route">{t('noRoute')}</p>
      </section>
    );
  const asset = depositCoin(route);
  return (
    <Terms
      name="deposit"
      title={t('depositTitle')}
      lines={[
        { cell: 'network', label: t('network'), value: route.network ?? t('notPublished') },
        { cell: 'asset', label: t('asset'), value: asset },
        {
          cell: 'minimum',
          label: t('minimum'),
          value: route.minimum ? t('amount', { amount: num.exact(route.minimum), asset }) : t('notPublished'),
        },
        { cell: 'deposit-fee', label: t('depositFee'), value: t('depositFeeLine') },
        {
          cell: 'deposit-time',
          label: t('depositTime'),
          value: route.confirmations ? t('confirmations', { count: String(route.confirmations) }) : t('notPublished'),
        },
      ]}
    />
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
    figure.known ? t('amount', { amount: num.exact(figure.value), asset: coinName(asset) }) : t('notPublished');
  return (
    <Terms
      name="withdraw"
      title={t('withdrawTitle')}
      lines={[
        { cell: 'withdraw-fee', label: t('withdrawFee'), value: terms ? money(terms.fee, terms.asset) : t('notPublished') },
        { cell: 'network-fee', label: t('networkFee'), value: terms ? money(terms.networkFee, terms.asset) : t('notPublished') },
        {
          cell: 'withdraw-time',
          label: t('withdrawTime'),
          value:
            terms && terms.arrivalSeconds !== null
              ? t('arrival', { minutes: String(Math.max(1, Math.ceil(terms.arrivalSeconds / 60))) })
              : t('notPublished'),
        },
      ]}
    />
  );
}
