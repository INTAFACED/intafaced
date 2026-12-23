import type { ApiResult } from '../../../shared/api';
import { myAdsCopy } from './p2p-my-ads-copy';

export function closeRefusal<T>(result: ApiResult<T>, t: ReturnType<typeof myAdsCopy.useCopy>['t']): ApiResult<T> {
  if (result.ok || result.code !== 'p2p.offer_has_open_trades') return result;
  const count = result.p2pLimit?.openTrades ?? String(result.p2pLimit?.openTradeIds?.length ?? '');
  if (!count) return result;
  return { ...result, message: count === '1' ? t('closeHasOneOpenTrade') : t('closeHasOpenTrades', { count }) };
}
