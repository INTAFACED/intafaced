/** What the front uses of the day around it: the market, a person's lists, price alerts and what they were told. */
import type { MarketsPart } from '../plug/markets';
import { derive, type Store } from './store';

export function createDaily({ userId, ...read }: { readonly userId: Store<string | null> } & Omit<MarketsPart, 'may'>): MarketsPart {
  const may: MarketsPart['may'] = derive((get) => {
    const own = get(userId) !== null;
    const kept = own ? ('account' as const) : ('sign in' as const);
    return {
      is: 'known' as const,
      value: { lists: own ? ('account' as const) : ('device' as const), alerts: kept, messages: kept, buy: kept },
      at: 0,
    };
  });
  return { ...read, may };
}
