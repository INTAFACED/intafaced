/** Follow a trader, whose file comes with the first thing somebody reads or presses there. */
import { NOT_YET } from '../base/known';
import type { FollowExample, FollowPart } from '../plug/follow';
import { asks, type Later } from './later';
import { perKey } from './store';

export function followLater(follow: Later<FollowPart>): FollowPart {
  const ask = asks(follow);
  return {
    whose: follow.live((now) => now.whose),
    looks: follow.live((now) => now.looks),
    look: perKey((id) => follow.live((now) => now.look(id))),
    drawn: follow.live((now) => now.drawn ?? NOT_YET),
    example: perKey((one) => follow.live((now) => now.example(one as FollowExample))),
    ask: (address, terms, again) => ask((now) => now.ask(address, terms, again)),
    forget: (id) => ask((now) => now.forget(id)),
  };
}
