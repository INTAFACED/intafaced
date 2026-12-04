import { defineCopy } from '../../../shared/i18n';

/** English source only. The perp desk's P&L layout: the account's value and P&L over time, and its closed trades. */
export const pnlCopy = defineCopy('trade.perps.pnl', {
  Value: 'Account value',
  Pnl: 'P&L',
  'Pnl chart': 'P&L over {range}',
  'Pnl ranges': 'Value and P&L range',
  'Pnl empty': 'The venue publishes no P&L for this range.',
  'Pnl no wallet': 'Connect the wallet your venue account belongs to, and its value and P&L show here.',
  Reading: 'Reading your account from the venue.',
  'Not read': 'Not read.',
  'Closed trades': 'Closed trades',
  'Trades bound': 'Up to {max} trades closed in the last {days} days.',
  'Trades none': 'No closed trades in this time.',
  'Trades no wallet': 'Connect the wallet your venue account belongs to, and its closed trades show here.',
  'Trades signed out': 'Sign in to see your closed trades.',
  'Sign in': 'Sign in',
  'Reading trades': 'Reading your closed trades.',
  Market: 'Market',
  Side: 'Side',
  Long: 'Long',
  Short: 'Short',
  Closed: 'Closed',
  'Net result': 'Net result',
  'Not reported': 'Not reported',
  'Rules line open': 'Both lines',
  'Journal masked': 'Privacy mode is on, so the journal’s figures stay hidden. Turn it off in Settings to open the journal here.',
});
