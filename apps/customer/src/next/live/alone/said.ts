/** What a refusal means for whoever lets an idea trade by itself, or stops it. */
import type { ApiResult } from '../../../shared/api';

export type Failure = Extract<ApiResult<unknown>, { ok: false }>;

const SAID: Readonly<Record<string, string>> = {
  'quant.signal_runs_off': 'Ideas can’t trade by themselves here yet. Nothing was started.',
  'quant.live_disabled': 'Ideas can’t trade by themselves here yet. Nothing was started.',
  'quant.run_not_found': 'It isn’t there any more.',
  'quant.live_run_reused': 'This was begun with other numbers already. Nothing more was started. Begin it again from its test.',
  'quant.live_request_invalid': 'One of these numbers can’t be used. Nothing was started. Look at them once more.',
  'quant.signal_order_bound': 'One trade can’t be that large here. Nothing was started.',
  'quant.signal_account_in_use': 'Something is still open there or being closed. Try again when it is closed.',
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
  'quant.run_not_signing': 'The exchange didn’t take that signature, so this one is over and traded nothing. Start it again.',
  'trade.venue_unavailable': 'The exchange couldn’t be asked right now. Try again in a moment.',
};
export const SILENT = 'No answer came. Press again: it goes on where it was, and nothing happens twice.';
/** The service's own word for it: the exchange hasn't said yet what became of a signature. The same call asks again. */
export const UNSAID = 'quant.live_plan_unavailable';
/** Something couldn't be asked just now, so nothing was decided. The same call may be made again. */
export const UNASKED = 'quant.strategy_unavailable';
/** The exchange said no for good, in its own words. */
const REFUSED = 'quant.strategy_refused';
/** After one of these the number of a start never works again: the next one needs a new number. */
export const OVER: ReadonlySet<string> = new Set([REFUSED, 'quant.run_not_signing', 'quant.live_run_reused']);
export const OTHER = 'Another account or wallet is open now. Nothing more was signed.';
export const AWAY = 'This can’t be read right now, so nobody can say that nothing trades.';

/** Nobody can say whether it happened. Asking the same again is safe for everything here: each has a number of its own, or only turns something off. */
export const isLost = ({ reason, code }: Failure): boolean =>
  (reason === 'uncertain' || reason === 'unreachable' || reason === 'invalid_response') && !(code !== undefined && code in SAID);

/** The exchange's own reason, as a sentence. */
const sentence = (words: string): string => {
  const said = words.trim();
  return said ? `${said[0]!.toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}` : 'That was turned down. Nothing was started.';
};
export const wordsOf = ({ code, message }: Failure): string =>
  code === REFUSED
    ? `${sentence(message)} So this start is over, and the next press begins a new one. If money had moved already, it waits in your list, where you take it back.`
    : (code !== undefined && SAID[code]) || sentence(message);
