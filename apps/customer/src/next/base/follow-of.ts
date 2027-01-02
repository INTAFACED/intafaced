/** The names of the room "Follow a trader", whether it runs now, the way to a copy that runs, and the address in what somebody pasted. */
import { COPY_PART } from '../places.ts';
import type { Plug } from '../plug.ts';
import { alsoNow } from './also.ts';
import type { Place } from './command/rows.ts';
import type { Visit } from './house.ts';

export const FOLLOW_TITLE = 'Follow a trader';
export const FOLLOW_CALLED = ['follow', 'copy trading', 'follow a trader', 'copy a trader'];
export const FOLLOW_ALSO = 'copytrade copy trade whale wallet address leaderboard what would be left mirror';

/** Whether it runs now, as the front door says it. Null: nobody knows yet, or not any more, and then nothing leads there. */
export function followRuns({ follow, nextDoor }: Pick<Plug, 'follow' | 'nextDoor'>): boolean | null {
  const now = nextDoor?.read();
  return !follow ? false : now?.is === 'known' ? now.value.some((one) => one.name === 'follow') : null;
}

const STOP_TITLE = 'Stop following a trader';
const STOP_CALLED = ['stop', 'end', 'cancel'].flatMap((verb) =>
  [
    'following',
    'copying',
    'following trader',
    'copying a trader',
    'copying trader',
    'following this trader',
    'copying this trader',
    'following traders',
    'copying traders',
    'following them',
    'copying them',
    'copy trading',
    'copy',
    'copies',
  ].map((what) => `${verb} ${what}`),
);
/**
 * "Stop following": to the copy itself, where its own button stands. It stops nothing. Offered also while new ones can't be begun, and while nobody can say
 * whether one runs. Known to have none: nothing leads there.
 */
export function copyPlaces({ follow, also }: Pick<Plug, 'follow' | 'also'>, visit: (to: Visit) => void): readonly Place[] {
  if (!follow?.copies) return [];
  const { ideas, ideasRead } = alsoNow(also?.read()),
    copies = ideas.filter(({ run }) => run.what === 'copy');
  const place = (id: string, now: string, part?: string): Place => ({
    id,
    title: STOP_TITLE,
    called: STOP_CALLED,
    whole: STOP_CALLED,
    kind: 'room',
    now: () => now,
    go: () => visit({ room: 'follow', ...(part ? { part } : {}) }),
  });
  if (copies.length)
    return copies.map(({ run }) =>
      place(`copy:${run.id}`, run.state === 'running' ? run.name : `${run.name}. Stopped, and not closed yet`, COPY_PART + run.id),
    );
  return ideasRead === 'all'
    ? []
    : [place('copies', ideasRead === 'reading' ? 'Your copies are still being read.' : 'Your copies can’t be read right now.')];
}

/** People paste a whole line, or the link of a page about a trader. The address is what counts, and one letter too many makes it no address. */
export const addressIn = (text: string): string | null => /(?<![0-9a-z])0x[0-9a-f]{40}(?![0-9a-z])/i.exec(text)?.[0].toLowerCase() ?? null;

/** The look a notice leads to. The room opens it once and forgets it here, so nobody who comes later finds it. */
let asked: string | null = null;
const watchers = new Set<() => void>();
export const followLook = {
  read: (): string | null => asked,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  set(next: string | null | undefined): void {
    if ((next ?? null) === asked) return;
    asked = next ?? null;
    for (const tell of watchers) tell();
  },
};
