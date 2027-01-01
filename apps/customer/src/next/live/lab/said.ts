/** What a refusal of the lab means for the person in front of it, in words they can act on. */
import type { RefusalCode } from '@intafaced/strategy-lab-contract';
import { wentNowhere, type ApiResult } from '../../../shared/api';
import { timeWords } from '../../base/locale';
import type { LabNo, LabOffer } from '../../plug/lab';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

const SAID: Readonly<Record<RefusalCode, string>> = {
  'lab.input_invalid': 'Couldn’t read that. Try other words.',
  'lab.sign_in': 'Sign in to test an idea.',
  'lab.not_found': 'It isn’t there any more.',
  'lab.not_understood': 'Part of this isn’t clear yet.',
  'lab.incomplete': 'Something is missing.',
  'lab.contradiction': 'Two of these rules conflict.',
  'lab.format_invalid': 'That number doesn’t work here. Choose another.',
  'lab.hash_wrong': 'The idea changed in the meantime. Review it again, then test it.',
  'lab.market_unknown': 'Coin not found.',
  'lab.market_differs': 'The idea and the backtest use different coins. Choose one.',
  'lab.stop_too_wide': 'A position in this coin can be liquidated before this stop is reached. Set a closer stop.',
  'lab.period_invalid': 'This period can’t be tested.',
  'lab.period_too_short': 'Not enough price history for this coin.',
  'lab.period_too_early': 'No price history that far back.',
  'lab.candles_missing': 'Price data for this period is incomplete, so the result would be wrong. Nothing was tested.',
  'lab.source_down': 'Price history can’t be read right now. Nothing was tested. Try again in a minute.',
  'lab.source_wrong': 'Price history is inconsistent right now. Nothing was tested. Try again later.',
  'lab.source_old': 'The latest prices haven’t arrived yet. Nothing was tested. Try again in a few minutes.',
  'lab.collecting': 'Loading price history for this coin. Try again in a minute.',
  'lab.held_back_seen': 'You have already seen results for some of these days, so a final check on them would prove nothing.',
  'lab.held_back_protected': 'Some of these days are reserved for another idea’s final check.',
  'lab.held_back_used': 'Final check already used. It works only once per idea.',
  'lab.held_back_none': 'No final check: no days were reserved for this idea.',
  'lab.try_first': 'Run the backtest first, then the final check.',
  'lab.cost_unset': 'One of the costs isn’t known, and without it the result would look too good. Nothing was tested.',
  'lab.app_fee_unset': 'INTAFACED’s fee isn’t set yet, and without it the result would look too good. Nothing was tested.',
  'lab.code_failed': 'The code failed while running. No result.',
  'lab.code_too_slow': 'The code takes too long to run. Make it simpler.',
  'lab.code_too_big': 'The code is too long. Shorten it.',
  'lab.number_too_big': 'A number in it is too large.',
  'lab.busy': 'Two backtests are already running. Wait for one to finish, then try again.',
  'lab.hour_full': 'Hourly limit reached. Nothing was tested. Try again later.',
  'lab.database_down': 'Your ideas can’t be read or saved at the moment. Try again in a minute.',
};
export const AWAY = 'Backtesting isn’t responding. Everything else works. Try again in a minute.';
/** Asked and not answered: it may have been tested. The lab knows the same question again, so asking it once more is no second try. */
export const LOST = 'The result didn’t arrive. Press again to get it. That doesn’t count as another try.';
/** A delete nobody answered. Their list is read again, and it knows. */
export const PERHAPS_GONE = 'No response. If the idea is no longer in your list, it was deleted.';
/** Its own first words are the best name an idea has: they find it again in the list. The lab keeps 80 letters of them. */
export function nameOf(words: string): string {
  const all = words.trim().replace(/\s+/g, ' ');
  if (all.length <= 80) return all;
  const cut = all.slice(0, 79);
  return `${(/^(.*\S)\s/.exec(cut)?.[1] ?? cut).replace(/[,;:.]+$/, '')}…`;
}
export const DOOR = 'Sign in to test an idea.';
export const OTHER: LabNo = { ok: false, words: 'You switched accounts. Enter the idea again there.' };
const isCode = (code: string | undefined): code is RefusalCode => code !== undefined && code in SAID;

export const wordsOf = (code: string | undefined): string | null => (isCode(code) ? SAID[code] : null);

/** The time of day and not how long it takes: the sentence stays on the screen while the hour goes on. Rounded up, so that it is never too early. */
const roomAgain = (seconds: number): string => {
  const at = Math.ceil((Date.now() + seconds * 1000) / 60_000) * 60_000;
  return `Hourly limit reached. Nothing was tested. You can continue at ${timeWords(at, { hour: '2-digit', minute: '2-digit' })}.`;
};

/** Why a test that began has no result. A code that isn't about the idea is a fault of ours: the lab tests the same again when it is asked, and counts one try. */
export function failedAs(code: string | undefined): { readonly words: string; readonly ours: boolean } {
  const words = wordsOf(code);
  return words ? { words, ours: false } : { words: 'The backtest failed on our side. It doesn’t count as a try.', ours: true };
}

/** A kind this page doesn't know yet is never called theirs. */
const kindOf = (kind: string): LabOffer['kind'] => (kind === 'almost' || kind === 'to_start' ? kind : 'like_it');

export function noOf(failure: Failure): LabNo {
  const { code, problems, offers, understood } = failure;
  if (code === 'lab.sign_in' || failure.reason === 'unauthorized') return { ok: false, words: DOOR, door: true };
  const words = code === 'lab.hour_full' && failure.waitSeconds !== undefined ? roomAgain(failure.waitSeconds) : wordsOf(code);
  if (!words) {
    if (failure.reason === 'uncertain') return { ok: false, words: LOST };
    const away = wentNowhere(failure) || failure.reason !== 'error' || (failure.status ?? 0) >= 500;
    return away ? { ok: false, words: AWAY, away: true } : { ok: false, words: 'Something went wrong. Nothing was tested. Try again.' };
  }
  return {
    ok: false,
    words,
    ...(code === 'lab.held_back_seen' ? { seen: true as const } : {}),
    ...(understood?.length ? { understood } : {}),
    ...(problems?.length ? { asks: problems.map(({ line, text, why }) => ({ line, about: text.trim() || null, why })) } : {}),
    ...(offers?.length ? { offers: offers.map(({ kind, text, changed }) => ({ words: text, changed, kind: kindOf(kind) })) } : {}),
  };
}
/** The same for a list or a test that is only read. */
export function readable<T>(answer: ApiResult<T>): ApiResult<{ value: T }> {
  if (answer.ok) return { ok: true, data: { value: answer.data } };
  // Its own code would be read as an exchange's (`readWords`), so only the words go on.
  const { code: _code, messageCopy: _copy, ...rest } = answer;
  return { ...rest, message: noOf(answer).words };
}
