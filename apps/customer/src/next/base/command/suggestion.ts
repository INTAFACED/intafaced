/** The question a search offers before anybody typed. The desk and Home show it in their first picture, so this file imports nothing of the search. */
import type { Live, Plug } from '../../plug.ts';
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

export function suggestionFor(p: Plug): string | null {
  if (!questionsOn(p)) return null;
  const who = current(p.who);
  if (who?.as !== 'person' || who.next?.wallet || p.mode === 'watching') return null;
  if (current(p.dangers)?.some((d) => d.market)) return 'Which trade needs attention?';
  if (current(p.positions)?.length) return 'Can I sleep?';
  if (current(p.bills)?.length) return 'Are my bills covered?';
  if (current(p.orders)?.length) return 'How many orders are waiting?';
  return 'Am I safe?';
}
