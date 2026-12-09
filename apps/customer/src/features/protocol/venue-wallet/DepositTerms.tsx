import { networkLabel } from '../blockers';
import { nativeCurrency } from '../wallet/transfer';
import { plainDecimal, type VenueDepositRoute } from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

/**
 * The venue's network by the one name the app gives it, on Money, here and on Supported assets alike (intafaced#14801):
 * the label for its chain id, which Money's wallet panel shows too.
 */
const routeNetwork = (route: VenueDepositRoute) => networkLabel(route.chainId).name;

/**
 * The network a venue withdrawal goes out on, filled in the withdraw form: the venue's own name for it, as the venue
 * publishes it (J-dex-protocol-05 #3), else the app's name for its chain. Only the Deposit's terms name it as Money does.
 */
export const withdrawNetwork = (route: VenueDepositRoute) => route.network ?? routeNetwork(route);

/**
 * The deposit's terms as the venue publishes them: each one it does not publish says so, never a made-up figure. Shown
 * before the account is connected too (intafaced#14801), so a trader knows the network, the asset, the minimum and the fee
 * before signing anything. The network is named as Money names it; the venue's own name for it follows when it differs.
 */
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
        <dd>{route.asset}</dd>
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
            ? t('termsArrivalValue', { n: String(route.confirmations), network: route.network ?? network })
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
