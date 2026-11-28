import { defineCopy } from '../../../shared/i18n';

// The venue account's margin mode (J-derivatives-25 #5). English source; curly apostrophes on purpose. The venue is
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
  notBuilt: 'The signed switch to cross isn’t built in this room, so nothing was signed and the account stays {mode}.',
});
