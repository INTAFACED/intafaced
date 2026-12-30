/** What a refusal means for whoever lets an idea trade by itself, or stops it. */
import type { ApiResult } from '../../../shared/api';

export type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export const GONE = 'It isn’t there any more.';
const SAID: Readonly<Record<string, string>> = {
  'quant.signal_runs_off': 'Ideas can’t trade by themselves here yet. Nothing was started.',
  'quant.live_disabled': 'Ideas can’t trade by themselves here yet. Nothing was started.',
  'quant.run_not_found': GONE,
  'quant.live_run_reused': 'This was begun with other numbers already. Nothing more was started. Begin it again from its test.',
  'quant.live_request_invalid': 'One of these numbers can’t be used. Nothing was started. Look at them once more.',
  'quant.signal_order_bound': 'One trade can’t be that large here. Nothing was started.',
  'quant.signal_account_in_use':
    'Something there is still open, is being closed, or has no answer from the exchange yet. Try again in a moment.',
  'quant.test_without_real_costs':
    'That test left out a cost that every real trade pays, so it says nothing about a real one. Test it again first.',
  'quant.test_without_trades': 'It never traded in its test, so nobody can say what it does with money. Nothing was started.',
  'quant.test_not_named': 'You never said how long a candle is, or how large a trade is. Choose it yourself first.',
  'quant.test_differs': 'This isn’t what was tested. Test exactly this first, then let it trade.',
  'quant.test_broken': 'This test can’t be trusted, so nothing can trade because of it. Test the idea again first.',
  'quant.test_on_made_up_prices': 'That test ran on made-up prices, so nothing can trade because of it. Test it on real ones first.',
  'quant.test_unfinished': 'That test has no answer yet. Nothing was started.',
  'quant.test_unread': 'The test can’t be looked at right now, so nothing was started. Try again in a moment.',
  'quant.strategy_unavailable': 'The exchange couldn’t be asked right now. Try again in a moment.',
  'quant.run_not_signing': 'This start is over for good, and it traded nothing. Start it again.',
  'quant.follow_not_theirs': 'It is over, or it was never written down here. Nothing was started. Press again to begin a new one.',
  'quant.follow_unread': 'What you said yes to can’t be looked at right now, so nothing was started. Try again in a moment.',
  'trade.venue_unavailable': 'The exchange couldn’t be asked right now. Try again in a moment.',
};
/** With one of these the service says that no idea trades by itself here at all. */
export const OFF_HERE: ReadonlySet<string> = new Set(['quant.signal_runs_off', 'quant.live_disabled']);
export const SILENT = 'No answer came. Press again: it goes on where it was, and nothing happens twice.';
/**
 * After one of these the number of a start never works again: the next one needs a new number. `quant.strategy_refused` isn't one of them. It also stands
 * for what can lift, such as a frozen account, and its money can lie in the start's account by then: a new number would move that a second time.
 */
export const OVER: ReadonlySet<string> = new Set(['quant.run_not_signing', 'quant.live_run_reused', 'quant.follow_not_theirs']);
export const OTHER = 'Another account or wallet is open now. Nothing more was signed.';
export const AWAY = 'This can’t be read right now, so nobody can say that nothing trades.';

/**
 * "Not now", whatever name it has: nobody can say whether it happened, or it couldn't be asked. A new name for that needs no line here. Asking the same
 * again is safe for everything here: each has a number of its own, or only turns something off.
 */
export const isLost = ({ reason, status }: Failure): boolean =>
  reason === 'uncertain' || reason === 'unreachable' || reason === 'invalid_response' || (status ?? 0) >= 500 || status === 429;
/** There are words of ours for it. */
export const isSaid = ({ code }: Failure): boolean => code !== undefined && code in SAID;

/** The exchange's own reason, as a sentence. */
const sentence = (words: string): string => {
  const said = words.trim();
  return said ? `${said[0]!.toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}` : 'That was turned down. Nothing was started.';
};
/** These can lift. A start waits for that. */
const LIFTS: Readonly<Record<string, string>> = {
  'quant.account_frozen': 'Your account is frozen, so nothing trades for you. Open it again in your account.',
  'quant.strategy_halted': 'We have stopped this one for now, so it can’t trade.',
};
/**
 * Any other "no". The record calls it `quant.strategy_refused`, and what arrives is the name of its cause, if that has one. Its text is written for us, so it
 * is said as a reason and not as our own sentence.
 */
const isTurnedDown = (no: Failure): boolean =>
  !isSaid(no) &&
  no.messageCopy === undefined &&
  no.status !== undefined &&
  no.status >= 400 &&
  no.status < 500 &&
  (no.reason === 'error' || no.code?.startsWith('quant.') === true);
export const wordsOf = (no: Failure): string => {
  const { code, message } = no,
    known = code === undefined ? undefined : (SAID[code] ?? LIFTS[code]);
  return known ?? (isTurnedDown(no) && message.trim() ? `That was turned down. The reason given: ${sentence(message)}` : sentence(message));
};
/** The same for a start of which something stands already: what they can do now. */
export const wordsAtStart = (no: Failure, begun: boolean): string =>
  begun && isTurnedDown(no) ? `${wordsOf(no)} Once that is settled, go on from here, or take it back.` : wordsOf(no);
