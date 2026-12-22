import { defineCopy } from '../../../../shared/i18n';

export const recordsCopy = defineCopy('trade.records', {
  family: 'Trading records',
  orders: 'Orders',
  positions: 'Positions',
  journal: 'Journal',
  account: 'Trading account',
  rules: 'Risk rules',
  downloads: 'Data downloads',
  side: 'Details',
  opening: 'Opening your trading records…',
  signedOut_orders: 'Sign in to see your orders',
  signedOut_positions: 'Sign in to see your positions',
  signedOut_journal: 'Sign in to see your journal',
  signedOut_account: 'Sign in to see your trading account',
  signedOut_rules: 'Sign in to set your risk rules',
  signedOut_downloads: 'Sign in to download market data',
  signedOutBody:
    'Your orders, positions, journal, trading account and risk rules live on your own venue account. Sign in, then connect the wallet that owns it.',
  signIn: 'Sign in',
  markets: 'See the markets',
  venueOffTitle: 'The trading venue isn’t answering',
  venueOffBody: 'Nothing here can be read until it answers. Nothing you hold has moved.',
  connectTitle: 'Connect the wallet that owns your venue account',
  connectBody:
    'Every figure here is read from your venue account, as the venue reports it. Nothing is shown until the wallet is connected.',
  asOf: 'As of {time}',
  from: 'From {venue}',
  unknown: 'Not reported',
  notRead: 'Not read yet',
});
