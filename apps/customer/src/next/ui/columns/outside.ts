/** Money that came from outside or went there, for the marks on the line of everything somebody has. */
import { add, isZero, sign } from '../../base/dec.ts';
import type { Dec, Event, Time } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { useKept } from './kept.ts';
import { useKnown, usePlug } from './kit.tsx';

export interface Crossed {
  id: string;
  at: Time;
  /** In dollars, below zero when it went out. A coin counts what it was worth when it moved. Null: nobody knows what that was. */
  amount: Dec | null;
  out: boolean;
}
type Told = Event & Pick<Partial<Line>, 'aside' | 'fee'>;
/** Without its fee, as "Came in" and "Went out" of a month on Money count it: the line's effect has the fee in it. */
const crossing = ({ effect, fee, amount }: Told): Dec | null => (effect != null && fee != null ? add(effect, fee) : amount);
/** Only what is done. What came into the person's own wallet beside a copied account isn't on that account's line. */
export const cameOrWent = (all: readonly Told[]): readonly Crossed[] =>
  all.flatMap((e) => {
    if ((e.what !== 'deposit' && e.what !== 'withdrawal') || e.aside || e.state !== 'done' || / in transit /.test(e.words)) return [];
    const amount = crossing(e);
    if (amount !== null && isZero(amount)) return [];
    return [{ id: e.id, at: e.at, amount, out: amount === null ? e.what === 'withdrawal' : sign(amount) < 0 }];
  });
/**
 * Read from the list that knows each of the person's places: the exchange alone calls a move into Spending a withdrawal, and nothing was taken
 * out by one.
 */
export function useOutside(): readonly Crossed[] {
  const plug = usePlug(),
    all = useKnown(plug.money?.activity({ what: 'money' }))?.lines,
    // whoever has no list of money has the exchange's
    only = useKnown(plug.money ? undefined : plug.events),
    done = cameOrWent(all ?? only ?? []);
  return useKept([done.map((e) => `${e.id} ${e.amount}`).join(' ')], () => done);
}
