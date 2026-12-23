import { coinName, isFuturesBalance } from '@intafaced/contracts/coin-name';
import { venueCopy } from './venue-copy';

/** The coin of a balance in a list that may hold the same coin twice: once for spot, once for futures. */
export function BalanceCoin({ asset }: { asset: string }) {
  const { t } = venueCopy.useCopy();
  if (!isFuturesBalance(asset)) return <>{asset}</>;
  return (
    <>
      {coinName(asset)} <span className="lt-quiet">{t('Perp account')}</span>
    </>
  );
}
