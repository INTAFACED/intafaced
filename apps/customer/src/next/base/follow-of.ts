/** The names of the room "Follow a trader", whether it runs now, and the address in what somebody pasted. */
import type { Plug } from '../plug.ts';

export const FOLLOW_TITLE = 'Follow a trader';
export const FOLLOW_CALLED = ['follow', 'copy trading', 'follow a trader', 'copy a trader'];
export const FOLLOW_ALSO = 'copytrade copy trade whale wallet address leaderboard what would be left mirror';

/** Whether it runs now, as the front door says it. Null: nobody knows yet, or not any more, and then nothing leads there. */
export function followRuns({ follow, nextDoor }: Pick<Plug, 'follow' | 'nextDoor'>): boolean | null {
  const now = nextDoor?.read();
  return !follow ? false : now?.is === 'known' ? now.value.some((one) => one.name === 'follow') : null;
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
