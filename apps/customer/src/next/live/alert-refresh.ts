import { dec, ZERO } from '../../data/decimal';
import type { AlertList } from '../../features/notifications/screen/notify-api';
import type { Live, Quote } from '../plug';
import type { Answer, Store } from './store';

// The service checks every three seconds. A move through a level is a hint to ask after that pass.
// Only the service can ring an alert. Keep the usual poll for a missed mark or a late sweep.
const AFTER_PASS_MS = 3500;
type Prices = Readonly<Record<string, Pick<Quote, 'mark'>>>;
type List = Store<Answer<AlertList>>;

export function earlierAlerts(kept: List, userId: Store<string | null>, quotes: Live<Prices>, refresh: (user: string) => void): List {
  function start() {
    let pending: ReturnType<typeof setTimeout> | undefined;
    let stopQuotes: (() => void) | undefined;
    let owner: string | null = null;
    function stop() {
      stopQuotes?.();
      clearTimeout(pending);
      pending = undefined;
      stopQuotes = undefined;
    }
    function listen() {
      const user = userId.read();
      if (owner !== user) stop();
      owner = user;
      const now = kept.read();
      const rows = 'value' in now && !now.late && now.value.evaluation.canFire ? now.value.items : [];
      const levels = rows.flatMap((row) => {
        if (row.userId !== user || row.status !== 'active' || row.kind !== 'price' || row.wait || row.market?.kind !== 'venue') return [];
        const level = dec(row.targetPrice);
        return level === null ? [] : [{ row, level, symbol: row.market.symbol }];
      });
      if (!user || !levels.length) return stop();
      stopQuotes?.();
      let previous = quotes.read();
      stopQuotes = quotes.watch(() => {
        const before = previous;
        const after = (previous = quotes.read());
        if (pending !== undefined || before.is !== 'known' || after.is !== 'known') return;
        for (const { row, symbol, level } of levels) {
          const from = before.value[symbol]?.mark;
          const to = after.value[symbol]?.mark;
          if (from === to) continue;
          const a = dec(from),
            b = dec(to);
          if (a === null || b === null || a <= ZERO || b <= ZERO) continue;
          const up = a < level && b >= level;
          const down =
            row.condition === 'crossing_down' || row.condition === 'crossing' ? a >= level && b < level : a > level && b <= level;
          if (!(row.condition === 'crossing' ? up || down : row.direction === 'above' ? up : down)) continue;
          pending = setTimeout(() => {
            pending = undefined;
            if (user === userId.read()) refresh(user);
          }, AFTER_PASS_MS);
          break;
        }
      });
    }
    const unlist = kept.watch(listen);
    const unuser = userId.watch(listen);
    listen();
    return () => {
      unlist();
      unuser();
      stop();
    };
  }

  let readers = 0;
  let end: () => void;
  return {
    read: kept.read,
    watch(change) {
      const off = kept.watch(change);
      if (++readers === 1) end = start();
      return () => {
        off();
        if (--readers === 0) end();
      };
    },
  };
}
