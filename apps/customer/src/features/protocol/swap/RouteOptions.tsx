import type { ProtocolRouteLeg, ProtocolRouteOptions, ProtocolSwapToken } from '@intafaced/contracts/protocol-swap';
import { DataTable } from '../../../shared/ui';
import { usePreferences } from '../../../shared/preferences';
import { shortContract } from '../wallet/transfer';
import { swapCopy } from './copy';
import { bpsToPercent, formatUnits } from './swap-math';

export function RouteOptions({
  routes,
  tokenOut,
  excluded,
  onExclude,
}: {
  routes: ProtocolRouteOptions;
  tokenOut: ProtocolSwapToken;
  excluded: readonly string[];
  onExclude: (pool: string, out: boolean) => void;
}) {
  const { language } = usePreferences();
  const { t } = swapCopy.forLocale(language);
  const status = (leg: ProtocolRouteLeg): string => {
    if (leg.status === 'best') return t('routeBest');
    if (leg.status === 'excluded') return t('routeExcluded');
    if (leg.status === 'lost')
      return t('routeLost', { amount: formatUnits(BigInt(leg.shortfall ?? '0'), tokenOut.decimals), token: tokenOut.name });
    return leg.reason === 'stale' ? t('routeStale') : leg.reason === 'unreadable' ? t('routeUnreadable') : t('routeNoLiquidity');
  };
  const isExcluded = (pool: string) => excluded.some((item) => item.toLowerCase() === pool.toLowerCase());
  return (
    <>
      <p>{t('routesNote', { block: routes.blockNumber })}</p>
      <DataTable label={t('routesTitle')} headers={[t('routePool'), t('routeFee'), t('routeOut'), t('routeStatus'), t('routeExclude')]}>
        {routes.legs.map((leg) => (
          <tr key={leg.pool} data-route-status={leg.status}>
            <td className="lt-num">{shortContract(leg.pool)}</td>
            <td className="lt-num">{bpsToPercent(leg.feeBps)}%</td>
            <td className="lt-num">
              {leg.quote === null ? '—' : `${formatUnits(BigInt(leg.quote.amountOut), tokenOut.decimals)} ${tokenOut.name}`}
            </td>
            <td>{status(leg)}</td>
            <td>
              <label>
                <input type="checkbox" checked={isExcluded(leg.pool)} onChange={(event) => onExclude(leg.pool, event.target.checked)} />{' '}
                {t('routeExclude')}
              </label>
            </td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}
