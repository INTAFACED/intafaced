/** What Support answered, among everything else that happened: the same list, and the same sign in every room. The service sends no notice for it, so it is made here. */
import type { Known, Live, Time } from '../../plug';
import type { Letter } from '../../plug/letters';
import type { Inbox, MarketsPart, Message } from '../../plug/markets';
import { derive, type Store } from '../store';
import { arrivalsOf } from './inbox';

type ReadAt = Readonly<Record<string, Time>>;
const NAME = 'letter:';
const noticeOf = (one: Letter, read: ReadAt): Message => ({
  id: `${NAME}${one.id}:${one.changed}`,
  at: one.changed,
  about: 'support',
  title: one.is === 'settled' ? 'We marked your message as resolved' : 'We answered you',
  words: one.title,
  market: null,
  letter: one.id,
  weight: 'calm',
  read: (read[one.id] ?? 0) >= one.changed,
});

/** `read`: when the newest answer in each letter was that somebody read here. The service doesn't keep it, so this device does. */
export function withAnswers(
  inbox: MarketsPart['inbox'],
  letters: Live<readonly Letter[]>,
  read: Live<ReadAt> & { set(next: ReadAt): void },
  userId: Store<string | null>,
): MarketsPart['inbox'] {
  const ours = derive((get): readonly Message[] => {
    const [now, seen] = [get(letters), get(read)];
    if (!('value' in now) || !('value' in seen)) return [];
    return now.value.filter(({ is }) => is === 'answered' || is === 'settled').map((one) => noticeOf(one, seen.value));
  });
  const both = derive((get): Known<Inbox> => {
    const [now, more] = [get(inbox), get(ours)];
    if (!('value' in now) || !more.length) return now;
    return {
      ...now,
      value: {
        list: [...now.value.list, ...more].sort((a, b) => b.at - a.at),
        unread: now.value.unread + more.filter((one) => !one.read).length,
      },
    };
  });
  return {
    ...both,
    async mark(which) {
      const mine = ours.read().filter((one) => !one.read && (which === 'all' || which.includes(one.id))),
        was = read.read();
      if (mine.length)
        read.set({
          ...('value' in was ? was.value : {}),
          ...Object.fromEntries(mine.flatMap((one) => (one.letter ? [[one.letter, one.at]] : []))),
        });
      const others = which === 'all' ? which : which.filter((id) => !id.startsWith(NAME));
      return others.length ? inbox.mark(others) : { done: true };
    },
    older: inbox.older,
    arrives: arrivalsOf(both, userId),
  };
}
