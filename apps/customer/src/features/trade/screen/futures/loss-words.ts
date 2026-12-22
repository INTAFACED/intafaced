import { num } from '../../../../data/figures';
import { MINUS } from '../../../../data/format';
import { displayAmount, displayCents } from '../../../../shared/money';

/** One name for each figure, in the command window, the ticket and the review. */
export const LOSS_AT_STOP = 'Loss at stop, est.';
export const RESULT_AT_STOP = 'P&L at stop, est.';
export const GAIN_AT_TARGET = 'Gain at target, est.';
export const RESULT_AT_TARGET = 'P&L at target, est.';
export const AT_MOST = 'At most {amount}';
export const COVER_AFTER = 'After it fills, {covers} of {of} {base} has a stop.';
export const COVER_AFTER_UNREAD = 'How much of the whole position has a stop isn’t known.';
export const THIS_ORDER_ONLY = 'This order only.';

const inDollars = (quote: string) => quote.startsWith('USD');

export const signedMoney = (amount: string, quote: string) =>
  inDollars(quote) ? num.moneyChange(amount) : `${displayCents(amount).replace('-', MINUS)} ${quote}`;
export const centsMoney = (amount: string, quote: string) => (inDollars(quote) ? num.money(amount) : `${displayCents(amount)} ${quote}`);
export const typedMoney = (amount: string, quote: string) =>
  inDollars(quote) ? `$${displayAmount(amount)}` : `${displayAmount(amount)} ${quote}`;
