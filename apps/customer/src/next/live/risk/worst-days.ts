/** Each open market's worst day over the past year, from the daily prices the app already reads. The own trades and a read account ask here. */
import { worstDayFromPastPrices, worstDayFromVenueCandles } from '../../base/worst-day';
import type { Live, MarketId, Position } from '../../plug';
import type { WorstDayMove } from '../../plug/lines';
import { pastPrices } from '../market';
import { answered } from '../services';
import { derive, has } from '../store';

const known = new WeakMap<object, { readonly at: number; readonly move: WorstDayMove }>();

/** A market whose days are still on their way is missing in it. Read and not there is an answer too: whoever waits for every one stops waiting. */
export const worstDaysOf = (positions: Live<readonly Position[]>): Live<Readonly<Record<MarketId, WorstDayMove>>> =>
  derive((get) => {
    const posRead = get(positions);
    if (!('value' in posRead) || posRead.value.length === 0) {
      return { is: 'known', value: {}, at: 'at' in posRead ? posRead.at : 0 };
    }
    const byMarket: Record<MarketId, WorstDayMove> = {};
    let at = posRead.at;
    for (const pos of posRead.value) {
      const past = answered(get(pastPrices(`${pos.market} 1d`)));
      if (!has(past)) {
        if (past.missing === 'unread') byMarket[pos.market] = { down: null, up: null };
        continue;
      }
      const raw = past.value;
      const cached = known.get(raw);
      const move =
        cached && cached.at === past.at
          ? cached.move
          : 'from' in raw
            ? worstDayFromPastPrices(raw, past.at)
            : worstDayFromVenueCandles(raw, past.at);
      if (!cached || cached.at !== past.at) known.set(raw, { at: past.at, move });
      byMarket[pos.market] = move;
      if (past.at > at) at = past.at;
    }
    return { is: 'known', value: byMarket, at };
  });
