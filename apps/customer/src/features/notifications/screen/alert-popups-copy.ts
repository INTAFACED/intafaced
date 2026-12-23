import { defineCopy } from '../../../shared/i18n';

export const alertPopupsCopy = defineCopy('notifications.alert-popups', {
  'While away': { one: 'An alert fired while you were away', other: '{count} alerts fired while you were away' },
  More: 'And {count} more. See them all in Alerts.',
  'Review order': 'Review order',
  'Let it pass': 'Let it pass',
  Passed: 'Taken off your list. Nothing was sent.',
  'Not passed': 'That was not saved, so this order still asks, in your list of orders.',
  'Answered before': 'This order was answered before: it was sent, or it may have been. Look at your orders and your position.',
});
