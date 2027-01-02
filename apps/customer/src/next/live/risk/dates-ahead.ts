/** What is published while they are away and moves what they hold, as one line beside "Can I walk away?". The verdict stays the judge's. */
import { aheadWords } from '../../base/big-dates';
import { someRead } from '../../base/known';
import type { Known, Live, Market, Order, Position } from '../../plug';
import type { BigDates } from '../../plug/big-dates';
import type { Leaving } from '../../plug/waits';
import { derive } from '../store';

/** As long as the verdict speaks for. */
const AWAY_MS = 86_400_000;
interface From {
  readonly dates: Live<BigDates | null>;
  readonly markets: Live<readonly Market[]>;
  readonly positions: Live<readonly Position[]>;
  readonly orders: Live<readonly Order[]>;
}
export const withDates = (walkAway: Live<Leaving>, { dates, markets, positions, orders }: From, now = Date.now): Live<Leaving> =>
  derive<Known<Leaving>>((get) => {
    const answer = get(walkAway),
      there = get(dates);
    if (!('value' in answer) || !answer.value.walk) return answer;
    if ('value' in there && !there.value) return answer;
    const [open, waiting, all] = [get(positions), get(orders), get(markets)];
    const ids = new Set([...someRead(open), ...someRead(waiting)].map((one) => one.market)),
      held = [...someRead(all)].filter(({ id }) => ids.has(id));
    if (!held.length) return answer;
    const { walk } = answer.value,
      at = now();
    if (there.is === 'loading') return { ...answer, value: { ...answer.value, walk: { ...walk, soon: true } } };
    const ahead = 'value' in there ? aheadWords(there.value!, at, at + AWAY_MS, held) : 'Big dates can’t be read right now.';
    return ahead ? { ...answer, value: { ...answer.value, walk: { ...walk, ahead } } } : answer;
  });
