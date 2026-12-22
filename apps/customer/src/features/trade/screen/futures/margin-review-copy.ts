import { defineCopy } from '../../../../shared/i18n';

export const marginReviewCopy = defineCopy('trade.futures.margin-review', {
  'Leverage title': 'Review your leverage on {symbol}',
  'Leverage confirm': 'Confirm leverage',
  'Leverage setting': 'New setting',
  'Leverage value': '{times}x, {mode}',
  mode_isolated: 'isolated margin',
  mode_cross: 'cross margin',
  'Leverage position': 'Open position',
  'Leverage now': 'Margin now',
  'Leverage after': 'Margin after',
  'Leverage posts': 'Taken from your free balance: {amount}',
  'Leverage releases': 'Returned to your free balance: {amount}',
  'Leverage same': 'No margin moves.',
  'Leverage unstated':
    'This venue doesn’t say how the change moves the margin of an open position. It can change the position’s liquidation price.',
  'Leverage unread': 'The venue’s answer about your margin could not be read, so nothing was sent. Try again in a moment.',
  'Move title in': 'Review moving {asset} into {name}',
  'Move title out': 'Review moving {asset} out of {name}',
  'Move confirm': 'Confirm move',
  'Move amount': 'Amount',
  'Move from': 'From',
  'Move to': 'To',
  'Main account': 'Your main account',
  'Move free': 'Free in {name} now',
  'Move unread': 'This margin account could not be read, so nothing was sent. Try again in a moment.',
  'Move above free': 'Only {free} {asset} is free in {name}, so this move can’t be made. Nothing was sent.',
});
