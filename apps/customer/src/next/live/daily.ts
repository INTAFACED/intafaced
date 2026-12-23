/** What the desk uses of the day around it: a person's lists and price alerts. What this front doesn't read yet says so. */
import type { Live, Refused } from '../plug';
import type { MarketsPart } from '../plug/markets';
import { derive, type Store } from './store';

const NOT_HERE = 'Not read here yet.';
const REFUSED: Refused = { refused: 'next.not_here', words: 'This page can’t do that.' };
const nothing = { is: 'unknown', why: NOT_HERE } as const;
const unread: Live<never> = { read: () => nothing, watch: () => () => undefined };

export function createDaily({
  userId,
  lists,
  alerts,
}: { readonly userId: Store<string | null> } & Pick<MarketsPart, 'lists' | 'alerts'>): MarketsPart {
  const may: MarketsPart['may'] = derive((get) => {
    const own = get(userId) !== null;
    const kept = own ? ('account' as const) : ('sign in' as const);
    return {
      is: 'known' as const,
      value: { lists: own ? ('account' as const) : ('device' as const), alerts: kept, messages: kept, buy: kept },
      at: 0,
    };
  });
  return {
    may,
    lists,
    alerts,
    assets: unread,
    asset: () => unread,
    find: () => [],
    moved: () => unread,
    away: unread,
    inbox: { ...unread, mark: async () => REFUSED, older: async () => false, arrives: () => () => undefined },
    todo: unread,
    swap: () => ({
      problems: [{ field: 'market', words: REFUSED.words, weight: 'stops' }],
      gives: null,
      gets: null,
      worst: null,
      price: null,
      cost: null,
      fee: null,
      smallest: null,
      draft: null,
    }),
  };
}
