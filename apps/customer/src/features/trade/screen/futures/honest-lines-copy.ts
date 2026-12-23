import { defineCopy } from '../../../../shared/i18n';

export const honestLinesCopy = defineCopy('trade.futures.honest-lines', {
  'Account lasts': 'Account would have lasted',
  'What it is label': 'What this number is',
  'What it is': {
    one: 'The past replayed, nothing more: your account now, and then with this order filled, run through the real prices from the last {count} day. The number is the day by which half of those runs had lost a tenth of your money to forced closes.',
    other:
      'The past replayed, nothing more: your account now, and then with this order filled, run through the real prices from each of the last {count} days. The number is the day by which half of those runs had lost a tenth of your money to forced closes.',
  },
  Over: 'over {days}',
  Days: { one: '{days} day', other: '{days} days' },
  'Days as now': { one: '{days} day, with or without it', other: '{days} days, with or without it' },
  'Days before and after': { one: '{days} day, {before} without it', other: '{days} days, {before} without it' },
  'Nothing left': { one: 'nothing left open, {days} day without it', other: 'nothing left open, {days} days without it' },
  'Too few days': {
    one: 'not known: under {count} day of prices for {coins}',
    other: 'not known: under {count} days of prices for {coins}',
  },
  'Left out': { one: 'Without {coins}: under {count} day of prices', other: 'Without {coins}: under {count} days of prices' },
  'Own stop': 'This order’s own stop isn’t counted: only stops that rest at the exchange are',
  'Home exchange': 'Home exchange',
  'Wall Street': 'Wall Street',
  Shut: '{home} is shut',
  'Shut until': '{home} is shut, opens {day} {time}',
  'Already waiting': 'Already waiting',
  'Waiting size': '{waiting} {base}',
  'Waiting size of': '{waiting} {base}, {total} in total',
  'Waiting stays': {
    one: '{count} order on {coins} stays, and can open a position again',
    other: '{count} orders on {coins} stay, and can open a position again',
  },
  'Open orders unread': 'Your open orders can’t be read now',
  'Cancel those': 'Cancel those',
});
