/** Follow a trader, whose file comes with the first thing somebody reads or presses there. */
import { NOT_YET } from '../base/known';
import type { FollowExample, FollowPart } from '../plug/follow';
import type { FollowCopies } from '../plug/follow-copy';
import { asks, type Later } from './later';
import { perKey } from './store';

/** `copies`: whoever trades here can carry one out. */
export function followLater(follow: Later<FollowPart & { readonly copies: FollowCopies }>): FollowPart & { readonly copies: FollowCopies } {
  const ask = asks(follow);
  return {
    whose: follow.live((now) => now.whose),
    looks: follow.live((now) => now.looks),
    look: perKey((id) => follow.live((now) => now.look(id))),
    drawn: follow.live((now) => now.drawn ?? NOT_YET),
    example: perKey((one) => follow.live((now) => now.example(one as FollowExample))),
    ask: (address, terms, again) => ask((now) => now.ask(address, terms, again)),
    forget: (id) => ask((now) => now.forget(id)),
    copies: {
      may: follow.live((now) => now.copies.may),
      all: follow.live((now) => now.copies.all),
      beside: perKey((id) => follow.live((now) => now.copies.beside(id))),
      begun: (look) => follow.here()?.copies.begun(look) ?? null,
      async start(one, step) {
        const did = await ask((now) => now.copies.start(one, step));
        return 'ok' in did ? { is: 'no', words: did.words, begun: false } : did;
      },
      stop: (id) => ask((now) => now.copies.stop(id)),
      renew: (id) => ask((now) => now.copies.renew(id)),
      bringBack: (id, closes) => ask((now) => now.copies.bringBack(id, closes)),
    },
  };
}
