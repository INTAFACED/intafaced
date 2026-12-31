import { messageOf, type Held } from '@intafaced/feature-kit';
import type { App } from './app.js';

/**
 * Whether what moves by itself may move for this person now. Asked right before each move, and the answer is never kept. Null: it may. Also what would
 * come back because the wallet ran low waits: whoever froze their account may have done it because somebody else empties that wallet.
 *
 * What a person asks for themselves is never asked about: to switch it off, or to have something in the wallet to pay with. It only goes to them.
 */
export async function heldFor(app: App, userId: string): Promise<Held | null> {
  try {
    return (await app.freeze.frozen(userId)) ? 'frozen' : null;
  } catch (err) {
    app.log.warn({ err: messageOf(err) }, 'nobody could say whether an account is frozen, so nothing moves by itself for it');
    return 'unanswered';
  }
}
