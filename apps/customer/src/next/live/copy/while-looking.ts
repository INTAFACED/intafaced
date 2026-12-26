/**
 * While somebody signed in looks at an account that isn't theirs, nothing of their own leaves: what they typed before, or what they press now, could be
 * meant for the account they see. Leaving it is one press, and then their own is back.
 */
import { accountWord, lookedAt } from '../../base/borrowed.ts';
import type { Plug } from '../../plug.ts';
import type { CopyPart } from '../../plug/copy.ts';

type Orders = Pick<Plug, 'review' | 'send'>;

export function whileLooking(now: CopyPart['now'], { review, send }: Orders): Orders {
  const words = (): string | null => {
    const one = lookedAt(now);
    return one && `You are looking at a ${accountWord(one.found.address).toLowerCase()}. Leave it first, then your own orders can be sent.`;
  };
  return {
    async review(draft, along) {
      const why = words();
      return why === null ? review(draft, along) : { refused: 'watching.look_only', words: why };
    },
    // Asked again: they can borrow one while the review of their own order still stands there.
    async send(reviewed, underway) {
      const why = words();
      return why === null ? send(reviewed, underway) : { result: 'refused', code: 'watching.look_only', words: why };
    },
  };
}
