/** What a refusal of the service means for the person in front of it, in words they can act on. */
import { wentNowhere, type ApiResult } from '../../../shared/api';
import type { FollowNo } from '../../plug/follow';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export const DOOR = 'Sign in to look at a trader.';
export const AWAY = 'Reading traders isn’t answering right now. Everything else works. Try again in a minute.';
/** Asking the same again starts nothing twice, so a lost answer costs nothing. */
export const LOST = 'The answer got lost on the way. Press again to get it.';
export const OTHER: FollowNo = { ok: false, words: 'Another account is open now. Paste the address again there.' };

const SAID: Readonly<Record<string, string>> = {
  'follow.input_invalid': 'That couldn’t be read. Paste the whole address, and choose the amount and the days again.',
  'follow.look_not_found': 'It isn’t there any more.',
  'follow.app_fee_unset': 'INTAFACED’s own fee isn’t set yet, and without it the answer would be too good. Nothing was read.',
  'follow.source_unset': 'Past trades can’t be read here yet.',
  'follow.too_many_requests': 'You asked for many of these in the last hour. Try again a little later.',
};

export function noOf(failure: Failure): FollowNo {
  const { code } = failure;
  if (code === 'follow.sign_in' || failure.reason === 'unauthorized') return { ok: false, words: DOOR, door: true };
  const words = code ? SAID[code] : undefined;
  if (words) return { ok: false, words };
  return { ok: false, words: failure.reason === 'uncertain' && !wentNowhere(failure) ? LOST : AWAY };
}
/** The same for a list or a look that is only read. */
export function readable<T>(answer: ApiResult<T>): ApiResult<{ value: T }> {
  if (answer.ok) return { ok: true, data: { value: answer.data } };
  // Its own code would be read as an exchange's (`readWords`), so only the words go on.
  const { code: _code, messageCopy: _copy, ...rest } = answer;
  return { ...rest, message: noOf(answer).words };
}
