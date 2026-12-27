/**
 * While somebody looks at an account that isn't theirs, nothing of their own leaves: what they typed before, or what they press now, could be meant for
 * the account they see. Leaving it is one press, and then their own is back. That holds for whoever is signed in, and for the play money of a browser.
 */
import { accountWord, borrowedOf, lookedAt } from '../../base/borrowed.ts';
import type { Plug } from '../../plug.ts';
import type { CopyPart } from '../../plug/copy.ts';

type Orders = Pick<Plug, 'preview' | 'review' | 'send'>;

/** `plays`: nobody is signed in, and this browser has an account of its own. Before it had one, a visitor had nothing to send. */
export function whileLooking(now: CopyPart['now'], { preview, review, send }: Orders, plays: () => boolean): Orders {
  const words = (): string | null => {
    const found = lookedAt(now)?.found ?? (plays() ? borrowedOf(now) : null);
    return found && `You are looking at a ${accountWord(found.address).toLowerCase()}. Leave it first, then your own orders can be sent.`;
  };
  return {
    // Said before they press: "You have no open position" about their own account would be read as the answer for the one on screen, with its trades.
    preview(draft) {
      const why = words(),
        own = preview(draft);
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
