import { defineCopy } from '../../../../shared/i18n';

export const tradedCopy = defineCopy('trade.perps.traded', {
  'Figures name': 'How you traded in {month}',
  'After fees': 'After fees',
  'Win rate': 'Win rate',
  'Win rate of': '{rate} of {count}',
  Average: 'Average trade',
  'Profit factor': 'Profit factor',
  'No losers': 'No losing trade',
  'Left out': {
    one: '{count} trade has no known result, so only the others count in the win rate, average and profit factor.',
    other: '{count} trades have no known result, so only the others count in the win rate, average and profit factor.',
  },
  'None known': {
    one: '{count} trade closed, but its result isn’t known.',
    other: '{count} trades closed, but none has a known result.',
  },
  'Counts from': 'The venue keeps your last {limit} fills, so trades count from {date}.',
  'How result': 'After fees: what this month’s fills made or lost, less their fees.',
  'How win rate': 'Win rate: trades that made money after fees, out of the trades that closed.',
  'How average': 'Average trade: what a closed trade made or lost after fees.',
  'How factor': 'Profit factor: what the winning trades made, divided by what the losing ones cost.',
  'How day': 'The count on a day is the trades that closed on it. Press the day to see them.',
  'Day closed': { one: '{count} trade', other: '{count} trades' },
  'Day name': { one: '{day}, {count} trade closed', other: '{day}, {count} trades closed' },
  'Day shown': { one: 'Closed on {date}, UTC: {count} trade', other: 'Closed on {date}, UTC: {count} trades' },
  'Day trades': 'Trades closed on {date}',
  'Show all': 'Show all trades',
  'Back to calendar': 'Back to the calendar',
  'Day empty': 'No trade closed on this day. Its result comes from fees, or from a position closed in part.',
  'Day unknown': 'The venue’s history doesn’t cover this day, so its trades aren’t known.',
  'Day differs': 'The day’s own result is {result}: it counts only that day’s fills. A trade counts all of its own, from open to close.',
});
