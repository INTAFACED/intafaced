import { defineCopy } from '../../../../shared/i18n';

export const honestLinesCopy = defineCopy('trade.futures.honest-lines', {
  'Forced close': 'Big forced close after',
  'What it is label': 'What this number is',
  'What it is':
    'The past replayed, nothing more: your account now, and then with this order filled, run through the real prices from each of the last {starts} days. The number is the day by which half of those runs had lost a tenth of your money to forced closes.',
  Over: 'over {days}',
  Days: { one: '{days} day', other: '{days} days' },
  'Days as now': { one: '{days} day, as now', other: '{days} days, as now' },
  'Days before and after': { one: '{before} → {days} day', other: '{before} → {days} days' },
  'Days before and after said': '{before} days now, {days} days with this order',
  'Nothing left': { one: '{days} day → nothing left open', other: '{days} days → nothing left open' },
  'Nothing left said': '{days} days now, nothing left open with this order',
  'Too few days': 'not known: under {fewest} days of prices for {coins}',
  'Left out': 'Without {coins}: under {fewest} days of prices',
  'Own stop': 'This order’s own stop isn’t counted: only stops that rest at the exchange are',
  'Home exchange': 'Home exchange',
  'Wall Street': 'Wall Street',
  Shut: '{home} is shut',
  'Shut until': '{home} is shut, opens {day} {time}',
});
