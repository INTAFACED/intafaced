/** The question a search offers before anybody typed. The desk and Home show it in their first picture, so this file imports nothing of the search. */
import type { Live, Plug, Time } from '../../plug.ts';
import { oneLineOn } from '../one-line.ts';

export const current = <T>(source?: Live<T>): T | null => {
  const read = source?.read();
  return read?.is === 'known' ? read.value : null;
};
export function questionsOn(p: Plug): boolean {
  try {
    return p.lines?.on ?? oneLineOn();
  } catch {
    return false;
  }
}

/** What the morning page keeps of the last time, and reads back in `morning.ts`. */
export interface MorningKept {
  readonly parts?: readonly string[];
  readonly struck?: readonly string[];
  /** When it was set. */
  readonly on?: Time;
}
type Mornings = Live<MorningKept> & { set(next: MorningKept): void };
const mornings = new WeakMap<Plug, Mornings>();
/** One for each plug: the page writes the one the search listens to, so the question is gone once the morning is set. */
export function morningKept(p: Plug): Mornings | null {
  let kept = mornings.get(p) ?? null;
  if (!kept && p.kept) mornings.set(p, (kept = p.kept<MorningKept>('morning', {})));
  return kept;
}
/** With fewer closed trades the answer is hardly more than a list of them (`ui/columns/asks-trading.tsx`). */
const ENOUGH = 5;
/**
 * What fits the hour while nothing is open and nothing waits. Before noon and before the first trade of the day: the page that sets up a whole morning, or the
 * same one as last time, until it is set. After a trade has closed today: how they trade, where the search can tell. Null: neither, or their trades aren't read.
 */
function ofTheDay(p: Plug, tells: boolean, now: Time): string | null {
  if (p.borrowed || p.replayAt !== undefined) return null;
  const trades = current(p.trades),
    last = trades?.[0]?.closedAt;
  if (!trades || last === undefined) return null;
  const isToday = (at: Time): boolean => new Date(at).toDateString() === new Date(now).toDateString();
  if (isToday(last)) return tells && trades.length >= ENOUGH && p.reading ? 'How am I trading?' : null;
  const hour = new Date(now).getHours(),
    kept = current(morningKept(p) ?? undefined);
  if (hour < 4 || hour >= 12 || !kept || (kept.on !== undefined && isToday(kept.on))) return null;
  return kept.parts?.length ? 'Same morning as last time' : 'Set up my morning';
}

export function suggestionFor(p: Plug, tells = false, now: Time = Date.now()): string | null {
  if (!questionsOn(p)) return null;
  const who = current(p.who);
  if (who?.as !== 'person' || who.next?.wallet || p.mode === 'watching') return null;
  if (current(p.dangers)?.some((d) => d.market)) return 'Which trade needs attention?';
  if (current(p.positions)?.length) return 'Can I sleep?';
  const day = current(p.orders)?.length === 0 ? ofTheDay(p, tells, now) : null;
  if (day) return day;
  if (current(p.bills)?.length) return 'Are my bills covered?';
  if (current(p.orders)?.length) return 'How many orders are waiting?';
  return 'Am I safe?';
}
