import { BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { useSession } from '../../session';
import { estimateNetworkFee, gasToken, useWallet, type VenueDepositRoute } from '../../protocol';
import { num } from '../../../data/figures';
import { useResource } from '../../../shared/resource';
import { tradingAccountCopy } from './trading-account-copy';

export function MoveTerms({
  owner,
  route,
  asset,
  partner,
  venue,
}: {
  owner: string;
  route: VenueDepositRoute | null;
  asset: string;
  partner: string;
  venue: { name: string };
}) {
  const { t } = tradingAccountCopy.useCopy();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const bank = useResource((signal) => api.call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }), `move-terms:${userId}`).resource;
  const gas = useResource(
    async () => ({
      ok: true as const,
      data: route ? await estimateNetworkFee((method, params) => wallet.read(method, params), route, owner, 1n) : null,
    }),
    `move-terms-gas:${owner}:${route?.token ?? ''}`,
  ).resource;
  const partnerFee =
    bank.status === 'loading'
      ? t('termReading')
      : bank.status === 'failed'
        ? t('termUnread')
        : bank.data.partnerFee === null
          ? t('termNotReported', { who: partner })
          : `${num.exact(bank.data.partnerFee)} ${asset}`;
  const gasFee = gas.status === 'ready' && gas.data?.known ? gas.data.amount : null;
  const coin = route ? gasToken(route.chainId).symbol : null;
  const unread = t('termUnread');
  return (
    <dl className="lt-kv" data-testid="move-terms">
      <div data-term="partner-fee">
        <dt>{t('termPartnerFee')}</dt>
        <dd>{partnerFee}</dd>
      </div>
      <div data-term="network-fee">
        <dt>{t('termNetworkFee')}</dt>
        <dd>{coin === null ? unread : gasFee === null ? t('termPaidIn', { gas: coin }) : `${num.coin(gasFee)} ${coin}`}</dd>
      </div>
      <div data-term="arrives">
        <dt>{t('termArrives')}</dt>
        <dd>{route ? arrives(route, venue.name, t) : unread}</dd>
      </div>
      <div data-term="minimum">
        <dt>{t('termMinimum')}</dt>
        <dd>{route ? (route.minimum ? `${num.exact(route.minimum)} ${asset}` : t('termNotReported', { who: venue.name })) : unread}</dd>
      </div>
    </dl>
  );
}

function arrives(route: VenueDepositRoute, venue: string, t: ReturnType<typeof tradingAccountCopy.useCopy>['t']): string {
  const seconds = route.arrivalSeconds;
  if (!seconds) return t('termArrivesCredited', { venue });
  return seconds < 45
    ? t('termArrivesSeconds', { count: seconds })
    : t('termArrivesMinutes', { count: Math.max(1, Math.round(seconds / 60)) });
}
