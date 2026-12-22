import { useVenueAccount } from '../../venue/VenueKit';
import { symbolsOf, useWatchlists } from '../../../watchlists';
import { useWhenSet } from '../../../../shared/outside';
import type { FirstMarkets } from './desk-plan';

export function FirstMarketsRead({ owner, onRead }: { owner: string | null; onRead: (markets: FirstMarkets) => void }) {
  const { positions } = useVenueAccount(owner, { positions: true });
  const lists = useWatchlists();
  const held = owner === null || positions.failure ? '' : positions.data?.value?.map((one) => one.symbol).join(' ');
  const own = lists.status === 'loading' ? undefined : lists.value.flatMap(symbolsOf).join(' ');
  useWhenSet(own === undefined || held === undefined ? null : `${own}|${held}`, (read) => {
    const [first = '', second = ''] = read.split('|').map((one) => one.trim());
    onRead({ own: first ? first.split(' ') : [], held: second ? second.split(' ') : [] });
  });
  return null;
}
