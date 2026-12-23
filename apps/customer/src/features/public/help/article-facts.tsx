import { coinName } from '@intafaced/contracts/coin-name';
import { useMemo } from 'react';
import { Lines, type Line } from '@intafaced/ui/app';
import { num } from '../../../data/figures';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createVenueAccountApi, depositCoin } from '../../protocol';
import { useVenueApi } from '../../trade';
import { helpArticleCopy as copy } from './help-article-copy';

const box = (lines: readonly Line[]) => (
  <div className="app-box">
    <Lines lines={lines} />
  </div>
);

export function ArticleFacts({ articleId, facts }: { articleId: string; facts: readonly Line[] }) {
  if (articleId === 'kb-deposit-trading') return <DepositFacts facts={facts} />;
  if (articleId === 'kb-withdraw') return <WithdrawFacts facts={facts} />;
  return box(facts);
}

function DepositFacts({ facts }: { facts: readonly Line[] }) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const { resource } = useResource((signal) => account.status(signal), 'help-article:venue-status');
  const data = resource.status === 'ready' ? resource.data : null;
  const route = data?.enabled && data.available ? (data.deposit ?? null) : null;
  const blank = t(resource.status === 'loading' ? 'reading' : resource.status === 'failed' ? 'notRead' : 'notPublished');
  return box([
    {
      label: t('arrives'),
      value: !route ? blank : route.confirmations ? t('arrivesConfirmed', { count: String(route.confirmations) }) : t('arrivesWhen'),
    },
    { label: t('networkFee'), value: t('networkFeeShown') },
    {
      label: t('smallest'),
      value: !route
        ? blank
        : route.minimum
          ? t('amount', { amount: num.exact(route.minimum), asset: depositCoin(route) })
          : t('notPublished'),
    },
    ...facts,
  ]);
}

function WithdrawFacts({ facts }: { facts: readonly Line[] }) {
  const { t } = copy.useCopy();
  const venue = useVenueApi();
  const { resource } = useResource((signal) => venue.publicFees(signal), 'help-article:venue-fees');
  const terms = resource.status === 'ready' ? (resource.data.value.withdrawal ?? null) : null;
  const blank = t(resource.status === 'loading' ? 'reading' : resource.status === 'failed' ? 'notRead' : 'notPublished');
  return box([
    {
      label: t('arrives'),
      value:
        terms && terms.arrivalSeconds !== null
          ? t('arrivesMinutes', { count: String(Math.max(1, Math.ceil(terms.arrivalSeconds / 60))) })
          : blank,
    },
    {
      label: t('venueFee'),
      value: terms?.fee.known ? t('amount', { amount: num.exact(terms.fee.value), asset: coinName(terms.asset) }) : blank,
    },
    ...facts,
  ]);
}
