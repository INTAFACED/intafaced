import { TRADE_SPREAD_START, TRADE_SPREAD_CHANGE, type SpreadRequest } from '@intafaced/contracts/trade-spread-procedures';
import { holdBook, type Held, type Box } from '../../../features/trade/plain';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { accountTurn as stands } from '../../../shared/account-stands';
import type { Note, Sent, OrdersDeps } from './engine';
import type { Facts } from './facts';
import { CHANGED, type Step } from './plan';

export async function sendSpread(
  request: SpreadRequest,
  step: Extract<Step, { do: 'order' }>,
  facts: Facts,
  note: Note,
  api: OrdersDeps['api'],
): Promise<Sent> {
  const { owner } = facts;
  const stopped = note.stops();
  if (stopped || note.over.aborted) return { is: 'refused', refusal: stopped ?? CHANGED };

  if (owner !== request.owner || facts.status.spreads !== true || step.together || step.intent.type !== 'market')
    return { is: 'refused', refusal: CHANGED };
  note({ by: 'answer', key: request.clientAlgoId });
  const sent = await api().call(TRADE_SPREAD_START, request);
  reloadVenueReads(`next-spreads:${owner}`);
  if (sent.ok)
    return {
      is: 'taken',
      ids: [sent.data.id],
      filled: '0',
      price: null,
      protected: false,
      // A leverage change produces a receipt per step. Only scheduling is done when this step returns.
      parts: [{ market: request.symbol, words: `Schedule the spread over ${request.minutes} minutes.`, state: 'done' }],
    };
  if (sent.status && [400, 401, 403, 404, 409, 422].includes(sent.status))
    return { is: 'refused', refusal: { refused: sent.code ?? 'next.spread', words: sent.message } };
  return { is: 'unanswered' };
}

/** A lost reply never calls start again. The service finds the existing schedule or retires the instruction. */
export async function settleSpread(owner: string, stood: number, held: Held, key: string, api: OrdersDeps['api'], box: Box) {
  if (stands(owner) !== stood) return false;
  const answer = await api().call(TRADE_SPREAD_CHANGE, { owner, clientAlgoId: key, action: 'settle' });
  if (!answer.ok || stands(owner) !== stood) return false;
  const received = answer.data.id !== null;
  const mine = holdBook(owner, box);
  if (!mine.list().some((row) => row.review === held.review)) return false;
  mine.settle(held, null, {
    reached: received,
    words: received
      ? 'Spread order received. See Open orders or History for fills.'
      : 'Spread order never started. You can review a new order.',
  });
  if (received) mine.sentAgain(held);
  reloadVenueReads(`next-spreads:${owner}`);
  return true;
}
