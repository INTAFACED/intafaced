/** Follow a trader, whose file comes with the first thing somebody reads or presses there. */
import type { FollowExample, FollowPart } from '../plug/follow';
import type { Later } from './later';
import { perKey } from './store';

const LOST = { ok: false, words: 'A part of the app didn’t load. Reload the page and try again.' } as const;

export function followLater(follow: Later<FollowPart>): FollowPart {
  const ask = async <T>(work: (now: FollowPart) => Promise<T>): Promise<T | typeof LOST> => {
    const now = follow.here() ?? (await follow.get().catch(() => null));
    return now ? work(now) : LOST;
  };
  return {
    whose: follow.live((now) => now.whose),
    looks: follow.live((now) => now.looks),
    look: perKey((id) => follow.live((now) => now.look(id))),
    example: perKey((one) => follow.live((now) => now.example(one as FollowExample))),
    ask: (address, terms, again) => ask((now) => now.ask(address, terms, again)),
    forget: (id) => ask((now) => now.forget(id)),
  };
}
