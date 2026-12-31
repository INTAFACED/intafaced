/** What a refusal of the lab means for the person in front of it, in words they can act on. */
import type { RefusalCode } from '@intafaced/strategy-lab-contract';
import { wentNowhere, type ApiResult } from '../../../shared/api';
import { timeWords } from '../../base/locale';
import type { LabNo, LabOffer } from '../../plug/lab';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

const SAID: Readonly<Record<RefusalCode, string>> = {
  'lab.input_invalid': 'That couldn’t be read. Say it in other words.',
  'lab.sign_in': 'Sign in to test an idea.',
  'lab.not_found': 'It isn’t there any more.',
  'lab.not_understood': 'Part of this isn’t clear yet.',
  'lab.incomplete': 'Something is still missing.',
  'lab.contradiction': 'Two parts of this don’t go together.',
  'lab.format_invalid': 'With that number the idea doesn’t work. Choose another one.',
  'lab.hash_wrong': 'The idea changed meanwhile. Read it once more, then test it.',
  'lab.market_unknown': 'There is no such coin to test on.',
  'lab.market_differs': 'The idea names one coin and the test another. Choose one of them.',
  'lab.stop_too_wide':
    'The exchange can close a trade in this coin before its price is that far away, so this stop wouldn’t hold. Choose a closer one.',
  'lab.period_invalid': 'These days can’t be tested.',
  'lab.period_too_short': 'This coin hasn’t traded long enough to test the idea on it.',
  'lab.period_too_early': 'There are no prices from that far back.',
  'lab.candles_missing': 'Some of the prices of these days are missing, so an answer would be wrong. Nothing was tested.',
  'lab.source_down': 'The prices of the past can’t be read at the moment. Nothing was tested. Try again in a minute.',
  'lab.source_wrong': 'The prices of the past don’t add up at the moment, so nothing was tested. Try again later.',
  'lab.source_old': 'The newest prices haven’t come yet, so nothing was tested. Try again in a few minutes.',
  'lab.collecting': 'The prices of this coin are being fetched. Try again in a minute.',
  'lab.held_back_seen': 'You have already seen what happened on some of these days, so a final check on them would prove nothing.',
  'lab.held_back_protected': 'Some of these days are set aside for the final check of another idea of yours.',
  'lab.held_back_used': 'The final check of this idea was used. It works only once.',
  'lab.held_back_none': 'No days were kept back for this idea, so it has no final check.',
  'lab.try_first': 'Test the idea first. The final check comes after that.',
  'lab.cost_unset': 'One of the costs isn’t known, and without it the answer would be too good. Nothing was tested.',
  'lab.app_fee_unset': 'INTAFACED’s own fee isn’t set yet, and without it the answer would be too good. Nothing was tested.',
  'lab.code_failed': 'The code stopped with a fault while it ran, so there is no result.',
  'lab.code_too_slow': 'The code takes too long to run. Make it simpler.',
  'lab.code_too_big': 'The code is too long. Paste less of it.',
  'lab.number_too_big': 'A number in it is too big to count with.',
  'lab.busy': 'Two of your tests are still running. Wait for one of them, then try again.',
  'lab.hour_full': 'You’ve reached the limit for one hour, so nothing was tested. Try again later.',
  'lab.database_down': 'Your ideas can’t be read or saved at the moment. Try again in a minute.',
};
export const AWAY = 'Testing isn’t answering right now. Everything else works. Try again in a minute.';
/** Asked and not answered: it may have been tested. The lab knows the same question again, so asking it once more is no second try. */
export const LOST = 'The answer got lost on the way. Press again to get it. That doesn’t count as another try.';
/** A delete nobody answered. Their list is read again, and it knows. */
export const PERHAPS_GONE = 'The answer got lost on the way. If the idea isn’t in your list any more, it is deleted.';
/** Its own first words are the best name an idea has: they find it again in the list. The lab keeps 80 letters of them. */
export function nameOf(words: string): string {
  const all = words.trim().replace(/\s+/g, ' ');
  if (all.length <= 80) return all;
  const cut = all.slice(0, 79);
  return `${(/^(.*\S)\s/.exec(cut)?.[1] ?? cut).replace(/[,;:.]+$/, '')}…`;
}
export const DOOR = 'Sign in to test an idea.';
export const OTHER: LabNo = { ok: false, words: 'Another account is open now. Say the idea again there.' };
const isCode = (code: string | undefined): code is RefusalCode => code !== undefined && code in SAID;

export const wordsOf = (code: string | undefined): string | null => (isCode(code) ? SAID[code] : null);

/** The time of day and not how long it takes: the sentence stays on the screen while the hour goes on. Rounded up, so that it is never too early. */
const roomAgain = (seconds: number): string => {
  const at = Math.ceil((Date.now() + seconds * 1000) / 60_000) * 60_000;
  return `You’ve reached the limit for one hour, so nothing was tested. You can go on at ${timeWords(at, { hour: '2-digit', minute: '2-digit' })}.`;
};

/** Why a test that began has no result. A code that isn't about the idea is a fault of ours: the lab tests the same again when it is asked, and counts one try. */
export function failedAs(code: string | undefined): { readonly words: string; readonly ours: boolean } {
  const words = wordsOf(code);
  return words
    ? { words, ours: false }
    : { words: 'Something broke on our side while it was tested. It isn’t your idea, and it doesn’t count as a try.', ours: true };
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
    return away ? { ok: false, words: AWAY, away: true } : { ok: false, words: 'That didn’t work, and nothing was tested. Try again.' };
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
