/**
 * While somebody signed in looks at an account that isn't theirs, nothing of their own leaves: what they typed before, or what they press now, could be
 * meant for the account they see. Leaving it is one press, and then their own is back.
 */
import { accountWord, lookedAt } from '../../base/borrowed.ts';
import type { Plug } from '../../plug.ts';
import type { CopyPart } from '../../plug/copy.ts';

type Orders = Pick<Plug, 'preview' | 'review' | 'send'>;

export function whileLooking(now: CopyPart['now'], { preview, review, send }: Orders): Orders {
  const words = (): string | null => {
    const one = lookedAt(now);
    return one && `You are looking at a ${accountWord(one.found.address).toLowerCase()}. Leave it first, then your own orders can be sent.`;
  };
  return {
    // Said before they press: "You have no open position" about their own account would be read as the answer for the one on screen, with its trades.
    preview(draft, detail) {
      const why = words(),
        own = preview(draft, detail);
      return why === null ? own : { ...own, problems: [{ field: 'account', words: why, weight: 'stops' }] };
    },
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
