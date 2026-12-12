import { useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useVenueApi } from '../../trade';
import { wayInCopy } from './way-in-copy';

const GIFT_READ_EVERY_MS = 5_000;

/**
 * The 25 TEST USDC the beta sends a new account, as the drawn three-stage bar. The app sees only the venue's own list of
 * money that arrived (`/arrivals`): until a USDC transfer lands there the first stage is the one in progress, then all
 * three are done. The send itself happens on the beta's box, which the app cannot read, so no stage is claimed early.
 */
export function TestMoney({ address }: { address: string }) {
  const { t } = wayInCopy.useCopy();
  const venue = useVenueApi();
  const { resource, reload } = useResource((signal) => venue.arrivals(address, signal), `way-in-gift:${address}:${keyOf(venue)}`);
  const landed =
    resource.status === 'ready' && resource.data.value.some((arrival) => arrival.kind === 'transfer_in' && /^USDC\b/i.test(arrival.asset));
  useTimeout(reload, landed || resource.status === 'loading' ? null : GIFT_READ_EVERY_MS, resource);
  return (
    <section className="app-wi__arrival" aria-label={t(landed ? 'arrived' : 'arriving')} data-testid="way-in-test-money">
      <p className="app-label app-t2">{t(landed ? 'arrived' : 'arriving')}</p>
      <p className="app-head">{t(landed ? 'fundsIn' : 'fundsComing')}</p>
      <p className="app-label app-t2">{t('fundsNote')}</p>
      <ol className="app-track">
        <li className={landed ? 'app-track--done' : 'app-track--now'} aria-current={landed ? undefined : 'step'}>
          {t('giftSent')}
        </li>
        <li className={landed ? 'app-track--done' : undefined}>{t('giftConfirming')}</li>
        <li className={landed ? 'app-track--done' : undefined}>{t('giftIn')}</li>
      </ol>
    </section>
  );
}
