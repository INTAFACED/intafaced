import { defineCopy } from '../../../shared/i18n';

// The venue account's margin mode (J-derivatives-25 #5 #6). English source; curly apostrophes on purpose. The venue is
// named only as its own status names it; every figure is the venue's own.
export const marginModeCopy = defineCopy('trade.margin-mode', {
  title: 'Margin mode',
  modeLine: 'Margin mode: {mode}',
  modeUnknown: 'Margin mode: not known',
  isolated: 'Isolated',
  cross: 'Cross',
  source: 'From {venue}',
  open: 'Switch margin mode',
  pickLine: 'Pick the mode for this account at {venue}. Only your wallet can switch it, by one venue action you sign.',
  close: 'Cancel',
  tiersUnpublished:
    'Refused: cross maintenance tiers are not published by this venue ({venue}), so this account can’t be switched to cross. Nothing was signed. The account stays {mode}.',
  modeNotKnown: 'Refused: {venue} doesn’t report this account’s margin mode, so it can’t be switched. Nothing was signed.',
  already: '{venue} already holds this account in cross.',
  alreadyIsolated: '{venue} already holds this account in isolated.',
  nothingBlocking: 'Precheck: nothing blocking. {venue} publishes its cross maintenance tiers:',
  tierLine: 'From {from} USDC: maintenance rate {rate} of notional, up to {leverage}× leverage',
  reading: 'Reading from {venue} which markets the switch sets…',
  readFailed: 'Refused: {venue} didn’t answer which markets the switch sets ({detail}). Nothing was signed. The account stays {mode}.',
  readTimedOut: { one: 'no answer within {count} second', other: 'no answer within {count} seconds' },
  noCrossMarket: 'Refused: {venue} offers cross on none of its markets. Nothing was signed. The account stays {mode}.',
  setsLine: 'Your wallet signs one {venue} action for each market it offers in cross, at your own leverage there (1× where you have none):',
  targetLine: '{symbol} to cross at {leverage}× leverage',
  sign: 'Sign the switch to cross',
  switched: '{venue} now holds this account in cross ({markets}), by your signed action.',
  switchRefused: 'Refused by {venue} on {symbol}: {detail}. The markets signed before it stay as {venue} reports them.',
  walletRejected: 'You declined in your wallet. Nothing was signed.',
  pending: 'Sent; {venue} has given no answer. The mode above is what {venue} reports now.',
  equity: 'Equity',
  maintenance: 'Maintenance requirement',
  ratio: 'Margin ratio',
  free: 'Free margin',
  notReported: 'not reported',
  asOfLabel: 'As of',
});
