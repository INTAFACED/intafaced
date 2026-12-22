import { defineCopy } from '../../../../shared/i18n';

export const positionCopy = defineCopy('trade.futures.position', {
  Stop: 'Stop',
  'No stop': 'No stop',
  Result: 'P&L',
  'Result percent': 'P&L %',
  'No stop said': 'No stop: nothing closes this position if the price moves against it.',
  'Stop was': 'Previous {price}',
  'Stop more': '+{count}',
  'Stop part': 'Partial {percent}',
  'Stop part said': 'The stops cover {covers} of {of}. The rest has no stop.',
  'Stop unread': 'Reading your orders from the venue.',
  'Liquidation away': '{distance} away',
  Unknown: 'Unknown',
  'Value column': 'Mkt value',
  'More on row': 'All figures and actions for {symbol}',
  'As of': 'As of {time}',
  Totals: 'Totals',
  'Total open': { one: '{count} position', other: '{count} positions' },
  'Total value': 'Value',
  'Total result': 'Open P&L',
  'Total margin': 'Margin',
});
