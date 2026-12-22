import { defineCopy } from '../../../../shared/i18n';

export const positionCopy = defineCopy('trade.futures.position', {
  Stop: 'Stop',
  'No stop': 'No stop',
  Result: 'P&L',
  'Result percent': 'P&L %',
  'No stop said': 'No stop: nothing closes this position if the price moves against it.',
  'Stop was': 'was {price}',
  'Stop more': '+{count}',
  'Stop part': 'Partial',
  'Stop part share': '{covers}/{of}',
  'Stop part said': 'The stops cover {covers} of {of}. The rest has no stop.',
  'Stop part unread': 'Cover unknown',
  'Stop part unread said': 'We haven’t read how much of this position the stops cover.',
  Unknown: 'Unknown',
  'Stop unread': 'We haven’t read your stops.',
  'Liquidation away': '{distance} away',
  Totals: 'Totals',
  'Total open': { one: '{count} position', other: '{count} positions' },
  'Total value': 'Value',
  'Total result': 'Open P&L',
  'Total margin': 'Margin',
});
