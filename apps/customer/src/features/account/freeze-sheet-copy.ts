import { defineCopy } from '../../shared/i18n';

export const freezeSheetCopy = defineCopy('account.freeze-sheet', {
  title: 'Freeze everything',
  ask: 'Freeze everything now?',
  body: 'Every session ends and every agent permission stops at once. Your money stays in your wallet and trading account.',
  sessions: 'Sessions ended',
  agents: 'Agent permissions stopped',
  money: 'Your money',
  moneyStays: 'Stays where it is',
  unread: 'Not read',
  lift: 'Unfreeze later',
  liftAfter: 'After you ask and {hours} h pass, with a new password and your passkey',
  liftUnset: 'After you ask and a wait, with a new password and your passkey',
  go: 'Freeze',
  usePassword: 'Use my password instead',
  noPasskey: 'Your passkey did not answer. Nothing was frozen. Use your password.',
});
