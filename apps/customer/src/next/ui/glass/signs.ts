/**
 * Holding the button is the yes. Where the only thing still missing is the wallet's own signature, it is asked for at once instead of behind
 * another press: in the app that is where the wallet shows its own question, with play money it is given. If it is refused, the move waits and says so.
 */
import type { Money } from '../../plug/money.ts';
import { known } from '../columns/trail.ts';

export async function sign(money: Money, id: string): Promise<void> {
  const m = known(money.moves.read())?.find((x) => x.id === id);
  if (m && !m.endedAt && m.needs?.what === 'signature') await money.reply(id, { signature: 'yes' }).catch(() => undefined);
}
