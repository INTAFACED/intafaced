/** Follow a trader, whose file comes with the first thing somebody reads or presses there. */
import type { FollowExample, FollowPart } from '../plug/follow';
import type { FollowCopies } from '../plug/follow-copy';
import type { Later } from './later';
import { perKey } from './store';

const LOST = { ok: false, words: 'A part of the app didn’t load. Reload the page and try again.' } as const;

/** `copies`: whoever trades here can carry one out. */
export function followLater(follow: Later<FollowPart & { readonly copies: FollowCopies }>): FollowPart & { readonly copies: FollowCopies } {
  const ask = async <T>(work: (now: FollowPart & { readonly copies: FollowCopies }) => Promise<T>): Promise<T | typeof LOST> => {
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
    copies: {
      may: follow.live((now) => now.copies.may),
      all: follow.live((now) => now.copies.all),
      beside: perKey((id) => follow.live((now) => now.copies.beside(id))),
      begun: (look) => follow.here()?.copies.begun(look) ?? null,
      async start(one, step) {
        const now = follow.here() ?? (await follow.get().catch(() => null));
        return now ? now.copies.start(one, step) : { is: 'no', words: LOST.words, begun: false };
      },
      stop: (id) => ask((now) => now.copies.stop(id)),
      renew: (id) => ask((now) => now.copies.renew(id)),
      bringBack: (id, closes) => ask((now) => now.copies.bringBack(id, closes)),
    },
  };
}
