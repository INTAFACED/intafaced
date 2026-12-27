/** What somebody last finished on an account that is only read, as the phone draws it: the trade with its sums, or what of it is there so far. */
import { useMemo } from 'react';
import { still } from '../../base/known.ts';
import { endedOf, lastTradeOf, type Ended, type LastTrade } from '../../base/last-trade.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known, Live } from '../../plug.ts';
import type { Before } from '../../plug/copy.ts';
import { useKnown, usePlug } from './kit.tsx';

const NOT_READ: Live<Before> = still<Before>({ is: 'loading' });
export interface OwnLast {
  readonly last: LastTrade | null;
  /** Its beginning isn't there yet, or isn't there at all: then nobody can say what it came to. */ readonly ended: Ended | null;
  /** Whether what they did before is there, on its way, or can't be read. */ readonly before: Known<Before>;
}
/** `market` absent: the newest of all. */
export function useOwnLast(market?: string): OwnLast {
  const plug = usePlug(),
    before = useLive(plug.borrowed?.before ?? NOT_READ),
    markets = useKnown(plug.markets),
    open = useKnown(plug.positions)
      ?.map((one) => one.market)
      .join(' ');
  return useMemo(() => {
    const read = 'value' in before ? before.value : null;
    if (!read || !markets) return { last: null, ended: null, before };
    const has = (id: string): boolean => markets.some((m) => m.id === id);
    return {
      last: lastTradeOf(read, has, market),
      ended:
        open === undefined
          ? null
          : endedOf(read, {
              market,
              future: (one) => markets.some((m) => m.id === one && m.kind === 'perp'),
              open: (one) => open.split(' ').includes(one),
            }),
      before,
    };
  }, [before, markets, market, open]);
}
