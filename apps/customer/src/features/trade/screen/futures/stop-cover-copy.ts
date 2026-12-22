import { defineCopy } from '../../../../shared/i18n';
import { COVER_AFTER, COVER_AFTER_UNREAD, THIS_ORDER_ONLY } from './loss-words';

export const stopCoverCopy = defineCopy('trade.futures.stop-cover', {
  'After fill': 'After fill',
  'Held long': 'Long {size} {base}',
  'Held short': 'Short {size} {base}',
  'Held none': 'No position',
  'Stops already': 'Stops already set',
  'New stop': 'New stop',
  'New stop value': '{size} {base} at {price}',
  'Without a stop': 'Without a stop',
  Amount: '{size} {base}',
  Unknown: 'Unknown',
  'This order': `${THIS_ORDER_ONLY} ${COVER_AFTER}`,
  'This order unread': `${THIS_ORDER_ONLY} ${COVER_AFTER_UNREAD}`,
  Filled: '{filled} {base} filled',
  'Filled part': '{filled} of {asked} {base} filled',
  'Cover part': { one: 'Stop covers {covers} of {of} {base}', other: 'Stops cover {covers} of {of} {base}' },
  'Cover whole': { one: 'Stop covers all {of} {base}', other: 'Stops cover all {of} {base}' },
  'Cover none': 'No stop on {of} {base}',
  'Cover flat': 'No position left',
  'Cover unread': 'Stop coverage unknown',
  'Cover checking': 'Checking stop coverage…',
  'Partly covered': { one: '{count} position partly covered', other: '{count} positions partly covered' },
  'Short of cover': '{none} without a stop · {part} partly covered',
  'Partly covered on': 'stops cover {covers} of {of} on {symbol}',
});
