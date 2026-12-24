/**
 * How an order stands now whose answer came late. That answer was true when it came: since then the order may have filled, or have been cancelled in
 * another tab, on the phone or at the exchange itself. So what is told of it is made again from the exchange's own lists for as long as it stands there.
 */
import type { Told as Kept, VenueOrder } from '../../../features/trade/plain';
import type { Known, Live, Told } from '../../plug';
import { has, kept, type Answer, type Store } from '../store';
import { orderWords, stillWaits, type Stands } from './holds';

export interface Lists {
  readonly open: Answer<readonly VenueOrder[]>;
  /** The newest orders of this account, with what became of each. */
  readonly placed: Answer<readonly { readonly order: VenueOrder; readonly placedAt: string }[]>;
}
/** One page of the exchange's list. A longer past isn't read for this. */
const PAGE = 100;
/** A list can have been on its way while the order reached the exchange, so only one from this long after the answer says that it is gone. */
const LAG_MS = 5_000;

const isIt = (id: string) => (one: VenueOrder) =>
  [one.venueClientOrderId, one.venueOrderId].some((name) => name?.toLowerCase() === id.toLowerCase());

export function standsOf({ order, at, since }: Pick<Kept, 'at' | 'since'> & { order: NonNullable<Kept['order']> }, lists: Lists): Stands {
  const { open, placed } = lists;
  const rests = has(open) ? open.value.find(isIt(order.id)) : undefined;
  const ended = (has(placed) ? [...placed.value] : [])
    .filter((one) => !stillWaits(one.order) && isIt(order.id)(one.order))
    .sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt))[0]?.order;
  // What is over stays over, whichever list was read last. One that was changed keeps its name: then the old one of the two is over, and it rests.
  if (ended && (!rests || rests.venueOrderId === ended.venueOrderId)) return { is: 'over', order: ended };
  if (!has(open) || open.late) return { is: 'not known' };
  if (rests) return { is: 'open', order: rests };
  // the answer is the newest that anybody knows
  if (open.at <= at + LAG_MS) return { is: 'as answered' };
  const beyond = has(placed) && placed.value.length >= PAGE && placed.value.every((one) => Date.parse(one.placedAt) > since);
  return { is: 'gone', asked: !beyond };
}

/** The whole sentence. The old stop or target that was still there beside a new one is only named while it is. */
export function wordsNow(told: Kept, lists: Lists | null): string {
  const { order, beside } = told;
  const open = lists?.open;
  const away =
    beside && open && has(open) && !open.late && open.at > told.at + LAG_MS && !open.value.some(isIt(beside.id))
      ? ` ${beside.words}`
      : null;
  if (!order || !lists) return away && told.words.endsWith(away) ? told.words.slice(0, -away.length) : told.words;
  const stands = standsOf({ ...told, order }, lists);
  if (stands.is === 'as answered') return told.words;
  const rest = [order.unsent, beside && !away ? beside.words : ''].filter(Boolean);
  return [orderWords(told.market, order, stands), ...rest].join(' ');
}

/** The same list with the words of now. Who watches it is told to the list behind it, because that counts what was heard. */
export function asTheyStand(list: Live<readonly Told[]>, lists: Store<Lists> | undefined): Live<readonly Told[]> {
  if (!lists) return list;
  const say = kept(({ now, open, placed }: Lists & { now: readonly Kept[] }) =>
    now.map((one) => ({ ...one, words: wordsNow(one, { open, placed }) })),
  );
  const same = kept((of: { value: readonly Told[]; at: number }): Known<readonly Told[]> => ({ is: 'known', ...of }));
  return {
    read() {
      const now = list.read();
      const value = now.is === 'known' ? (now.value as readonly Kept[]) : [];
      return now.is === 'known' && value.some((one) => one.order || one.beside)
        ? same({ value: say({ now: value, ...lists.read() }), at: now.at })
        : now;
    },
    watch(onChange) {
      const stops = [list.watch(onChange), lists.watch(onChange)];
      return () => stops.forEach((stop) => stop());
    },
  };
}
