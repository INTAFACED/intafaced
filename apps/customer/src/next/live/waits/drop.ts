/** Taking a waiting order off the list, and what is said when our service didn't take one. It comes with the press. */
import { deletePriceAlert } from '../../../features/notifications/screen/alert-calls';
import { settleFailure } from '../../../features/notifications/screen/alerts-model';
import { inWaitTurn, passWait } from '../../../features/notifications/plain';
import type { WaitRow } from '../../../features/trade/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Refused } from '../../plug';
import { KEPT, no } from './plan';

const WENT = no('sent', 'This one was sent, or may have been, so it can’t be cancelled here. Check your orders and your position.');

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
export function failed(answer: Failed): Refused {
  const settled = settleFailure(answer);
  if (settled.kind === 'unknown')
    return no('unanswered', 'No response, so it may be waiting. Check your waiting orders before you enter it again.');
  switch (settled.refusal) {
    case 'signedOut':
      return no('sign_in', 'Sign in first. Nothing waits.');
    case 'quotaReached':
      return no('many', 'You have as many alerts and waiting orders as you may have. Take one away first.');
    case 'notFound':
      return no('gone', 'It doesn’t wait any more.');
    default:
      return no('refused', 'Our service didn’t take it, so nothing waits. Try again in a moment.');
  }
}

export interface DropDeps {
  readonly api: ApiClient;
  readonly user: string;
  /** Asks for the list again, now. */
  readonly again: () => void;
  /** The order as our service has it now. Null: it keeps none by that name. */
  readonly asKept: (id: string) => Promise<WaitRow | null | 'unread'>;
  /** It went out, or may have. */
  readonly sent: (row: WaitRow) => boolean;
}
export async function dropWait(
  { api, user, again, asKept, sent }: DropDeps,
  id: string,
): Promise<{ id: string; words?: string } | Refused> {
  const done = await inWaitTurn(id, async () => {
    const row = await asKept(id);
    if (row === 'unread') return KEPT;
    if (!row || row.wait.answer === 'passed') return no('gone', 'It doesn’t wait any more.');
    if (sent(row)) return WENT;
    if (row.wait.fired && !row.wait.moved) return null;
    const taken = await deletePriceAlert(api, id);
    again();
    if (!taken.ok) return KEPT;
    return taken.data.deleted ? { id, words: 'It doesn’t wait any more. Nothing was sent.' } : no('gone', 'It doesn’t wait any more.');
  });
  if (done) return done;
  const passed = await passWait(api, user, id);
  again();
  if (!passed.ok) return KEPT;
  // Another tab or device was first.
  return passed.data.alert.wait?.answer === 'opened' ? WENT : { id, words: 'Taken off your list. Nothing was sent.' };
}
