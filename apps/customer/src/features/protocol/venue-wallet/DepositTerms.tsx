import { networkLabel } from '../blockers';
import { nativeCurrency } from '../wallet/transfer';
import { depositCoin, plainDecimal, type VenueDepositRoute } from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

export const routeNetwork = (route: VenueDepositRoute) => networkLabel(route.chainId).name;

export const withdrawNetwork = (route: VenueDepositRoute) => route.network ?? routeNetwork(route);

export function DepositTerms({ route, t }: { route: VenueDepositRoute; t: T }) {
  const network = routeNetwork(route);
  const venueName = route.network && route.network !== network ? route.network : null;
  const gas = nativeCurrency(route.chainId)?.symbol ?? null;
  return (
    <dl data-testid="deposit-terms" aria-label={t('termsTitle')}>
      <div>
        <dt>{t('termsNetwork')}</dt>
        <dd>{network}</dd>
      </div>
      {venueName ? (
        <div>
          <dt>{t('termsVenueName')}</dt>
          <dd>{venueName}</dd>
        </div>
      ) : null}
      <div>
        <dt>{t('termsAsset')}</dt>
        <dd>{depositCoin(route)}</dd>
      </div>
      <div>
        <dt>{t('termsMinimum')}</dt>
        <dd>{route.minimum ? t('termsMinimumValue', { amount: plainDecimal(route.minimum) }) : t('termsMinimumNone')}</dd>
      </div>
      <div>
        <dt>{t('termsFee')}</dt>
        <dd>{gas ? t('termsFeeValue', { network, gas }) : t('termsFeeValueNoGas', { network })}</dd>
      </div>
      <div>
        <dt>{t('termsArrival')}</dt>
        <dd>
          {route.confirmations
            ? t('termsArrivalValue', { count: String(route.confirmations), network: route.network ?? network })
            : t('termsArrivalNone')}
        </dd>
      </div>
      <div>
        <dt>{t('termsSigned')}</dt>
        <dd>{t('termsSignedValue')}</dd>
      </div>
    </dl>
  );
}
