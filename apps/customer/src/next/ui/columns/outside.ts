/** Money that came from outside or went there, for the marks on the line of everything somebody has. */
import { add, isZero, sign } from '../../base/dec.ts';
import type { Dec, Event, Range, Time } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { cameSaid } from '../glass/came.ts';
import { useKept } from './kept.ts';
import { useKnown, usePlug } from './kit.tsx';

export interface Crossed {
  id: string;
  at: Time;
  /** In dollars, below zero when it went out. A coin counts what it was worth when it moved. Null: nobody knows what that was. */
  amount: Dec | null;
  out: boolean;
}
type Told = Event & Pick<Partial<Line>, 'aside' | 'fee' | 'where'>;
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
function useTold(): { all: readonly Told[]; coming: string | null } {
  const plug = usePlug(),
    money = useKnown(plug.money?.activity({ what: 'money' })),
    // whoever has no list of money has the exchange's
    only = useKnown(plug.money ? undefined : plug.events);
  return { all: money?.lines ?? only ?? [], coming: money?.coming?.[0] ?? null };
}
export function useOutside(): readonly Crossed[] {
  const done = cameOrWent(useTold().all);
  return useKept([done.map((e) => `${e.id} ${e.amount}`).join(' ')], () => done);
}

const DAY = 86_400_000;
/** What came or went in the last 24 hours, in one sentence. It names the wallet where all of it came in there. Null: nothing did. */
export function addedSaid(all: readonly Told[], now: number): string | null {
  const lately = all.filter((e) => e.at > now - DAY),
    crossed = cameOrWent(lately);
  if (!crossed.length) return null;
  const ids = new Set(crossed.map((e) => e.id)),
    isWallet = crossed.every((e) => !e.out) && lately.every((e) => !ids.has(e.id) || e.where === 'wallet');
  return `${cameSaid(crossed)}${isWallet ? ' to your wallet' : ''}`;
}
/**
 * The same under the total, where a new account's first money makes it jump and no gain says why. Null where the line of the past is drawn: that one
 * writes it at its own moment. Money can lie there some seconds before a list tells of it, and then this says that the list is still coming. `line`: the span of that line and how many points it is drawn from. Left out: no line stands there.
 */
export function useAdded(line?: { range: Range; least: number }): string | null {
  const plug = usePlug(),
    { all, coming } = useTold(),
    past = useKnown(line && plug.worth(line.range, 'everything'));
  if (line && (!past || past.filter((p) => p.v > 0).length >= line.least)) return null;
  return addedSaid(all, Date.now()) ?? coming;
}
