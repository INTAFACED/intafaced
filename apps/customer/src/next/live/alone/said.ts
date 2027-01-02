/** What a refusal means for whoever lets an idea trade by itself, or stops it. */
import type { ApiResult } from '../../../shared/api';

export type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export const GONE = 'It isn’t there any more.';
const SAID: Readonly<Record<string, string>> = {
  'quant.signal_runs_off': 'Automated trading isn’t available here yet. Nothing was started.',
  'quant.live_disabled': 'Automated trading isn’t available here yet. Nothing was started.',
  'quant.run_not_found': GONE,
  'quant.live_run_reused': 'Already started with other numbers. Nothing more was started. Start it again from its backtest.',
  'quant.live_request_invalid': 'One of these numbers isn’t valid. Nothing was started. Check them again.',
  'quant.signal_order_bound': 'That trade size is above the maximum here. Nothing was started.',
  'quant.signal_account_in_use': 'Something is still open, closing or unconfirmed at the exchange. Try again in a moment.',
  'quant.test_without_real_costs': 'That backtest left out a cost every real trade pays. Run it again first.',
  'quant.test_without_trades': 'It made no trades in its backtest, so there is no result to go by. Nothing was started.',
  'quant.test_not_named': 'Choose the timeframe and the trade size first.',
  'quant.test_differs': 'This differs from what was tested. Backtest exactly this first.',
  'quant.test_broken': 'This backtest isn’t reliable, so it can’t start automated trading. Run it again first.',
  'quant.test_on_made_up_prices': 'That backtest used simulated prices, so it can’t start automated trading. Run it on real prices first.',
  'quant.test_unfinished': 'That backtest has no result yet. Nothing was started.',
  'quant.test_unread': 'The backtest can’t be read right now. Nothing was started. Try again in a moment.',
  'quant.strategy_unavailable': 'The exchange couldn’t be asked right now. Try again in a moment.',
  'quant.run_not_signing': 'This start has ended without a trade. Start it again.',
  'quant.follow_not_theirs': 'It has ended or was never recorded here. Nothing was started. Press again to start a new one.',
  'quant.follow_unread': 'What you accepted can’t be read right now. Nothing was started. Try again in a moment.',
  'trade.venue_unavailable': 'The exchange couldn’t be asked right now. Try again in a moment.',
};
export const SILENT = 'No response. Press again: it continues where it was, and nothing happens twice.';
/**
 * After one of these the number of a start never works again: the next one needs a new number. `quant.strategy_refused` isn't one of them. It also stands
 * for what can lift, such as a frozen account, and its money can lie in the start's account by then: a new number would move that a second time.
 */
export const OVER: ReadonlySet<string> = new Set(['quant.run_not_signing', 'quant.live_run_reused', 'quant.follow_not_theirs']);
export const OTHER = 'Another account or wallet is open now. Nothing more was signed.';
export const CLOSED_IN_FREEZE =
  'Everything it held is closed. Its money stays where it is while your account is frozen. Bring it back once your account is open.';
export const AWAY = 'This can’t be read right now. Something may still be trading.';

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
  return said ? `${said[0]!.toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}` : 'Rejected. Nothing was started.';
};
/** These can lift. A start waits for that. */
const LIFTS: Readonly<Record<string, string>> = {
  'quant.account_frozen': 'Your account is frozen, so automated trading is off. Unfreeze it in your account.',
  'quant.strategy_halted': 'Paused by INTAFACED, so it can’t trade.',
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
  return known ?? (isTurnedDown(no) && message.trim() ? `Rejected. The reason given: ${sentence(message)}` : sentence(message));
};
/** The same for a start of which something stands already: what they can do now. */
export const wordsAtStart = (no: Failure, begun: boolean): string =>
  begun && isTurnedDown(no) ? `${wordsOf(no)} Once that is resolved, continue from here or take it back.` : wordsOf(no);
