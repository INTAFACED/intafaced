import { useWhenSet } from '../../../../shared/outside';
import { useWallet } from '../../../protocol';
import { symbolsOf, useWatchlists } from '../../../watchlists';
import { useVenueAccount } from '../../venue/VenueKit';
import type { FirstMarkets } from './desk-plan';

export function FirstMarketsRead({ owner, onRead }: { owner: string | null; onRead: (markets: FirstMarkets) => void }) {
  const restoring = useWallet().status === 'restoring';
  const { positions } = useVenueAccount(owner, { positions: true });
  const lists = useWatchlists();
  const own = lists.status === 'loading' ? undefined : lists.value.flatMap(symbolsOf);
  const held = owner === null || positions.failure ? [] : positions.data?.value?.map((one) => one.symbol);
  useWhenSet(restoring || !own || !held ? null : JSON.stringify({ own, held }), (read) => onRead(JSON.parse(read) as FirstMarkets));
  return null;
}
