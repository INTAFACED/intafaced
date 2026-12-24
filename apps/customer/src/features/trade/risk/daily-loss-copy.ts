import { defineCopy } from '../../../shared/i18n';

const en = {
  explain:
    'A rule that makes trading stricter applies at once. One that loosens it (a higher limit, warning instead of stopping, turning it off) waits 24 hours, so a bad day cannot talk you out of it. Closing a position, moving a stop or target and cancelling an order are never held.',
  checking: 'Checking the venue',
  unread:
    'Your daily loss limit could not be read just now, so whether it is on is not known here. Every order is still checked against it.',
  connect: 'Connect your wallet to see and set your daily loss limit.',

  heading: 'Daily loss limit',
  intro:
    'Counts what trading on your venue account lost since 00:00 UTC, as the venue reports it: closed trades, fees, funding, and what your open positions lost since then. Deposits and withdrawals are not counted.',
  off: 'Off',
  onAdvisory: 'On: warn me once today’s loss reaches {limit} {asset}',
  onBlocking: 'On: stop new trades once today’s loss reaches {limit} {asset}',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  modeLabel: 'When the limit is reached',
  warnMe: 'Warn me',
  stopNew: 'Stop new trades',
  warnMeHint: 'New opening orders still go, after you confirm.',
  stopNewHint:
    'New opening orders are refused until the day resets. Those placed here that still wait are cancelled too, if you allowed INTAFACED to set your stops. Closing orders still go.',
  limitLabel: 'Limit ({asset})',
  save: 'Save',
  saving: 'Saving',
  cancel: 'Cancel',
  resets: 'The day resets at 00:00 UTC: next at {time}.',
  today: 'Today’s loss from {venue}: {loss} {asset} of your {limit} {asset} limit.',
  todayOff: 'Today’s loss from {venue}: {loss} {asset}.',
  todayAsOf: 'As of {time}.',
  todayUnread: 'Today’s loss could not be read from {venue} just now. It is not counted as no loss.',
  reached: 'Reached: today’s loss of {loss} {asset} has reached your limit of {limit} {asset}.',
  reachedBefore:
    'Reached today: your loss got to your limit of {limit} {asset}. It is {loss} {asset} now, and new opening orders still wait until the day resets at {time}. Closing, stops and cancels still go.',
  pendingHeading: 'Waiting 24 hours',
  pendingTerms: 'Asked: {terms}. Takes effect at {time}.',
  pendingOff: 'Asked: turn the limit off. Takes effect at {time}.',
  pendingUntil: 'Until then {terms} still holds.',
  termsAdvisory: 'warn me at {limit} {asset}',
  termsBlocking: 'stop new trades at {limit} {asset}',
  savedNow: 'Saved. It applies now.',
  savedWaits: 'Saved. It loosens your limit, so it waits 24 hours, until {time}.',
  saveFailed: 'Not saved: {detail}',
  limitInvalid: 'Write the limit as a number above zero, like 100 or 250.5.',
  openRules: 'Change the limit',

  deskAdvisory:
    'Daily loss limit reached: you have lost {loss} {asset} today, reaching your limit of {limit} {asset}. New opening orders ask you to confirm first.',
  deskBlocking:
    'Daily loss limit reached: you have lost {loss} {asset} today, reaching your limit of {limit} {asset}. New opening orders are stopped until the day resets at {time}. Closing, stops and cancels still go.',
  deskUnread:
    'Your daily loss limit of {limit} {asset} is on, and today’s loss could not be read from {venue} just now. It is not counted as no loss.',
  confirmHeading: 'You have reached your daily loss limit',
  confirmBody: 'Today’s loss of {loss} {asset} has reached your daily loss limit of {limit} {asset}.',
  confirmUnread: 'Today’s loss could not be read just now, so your daily loss limit of {limit} {asset} cannot be checked.',
  confirmAccept: 'Open it anyway, past my daily loss limit of {limit} {asset}',
  refusedHeading: 'Stopped by your daily loss limit',
  refusedBody:
    'Today’s loss of {loss} {asset} has reached your daily loss limit of {limit} {asset}, so this opening order was refused. Nothing was sent. The day resets at {time}.',
  refusedUnreadable:
    'Today’s loss could not be counted, so your daily loss limit of {limit} {asset} could not be checked and this opening order was refused. Nothing was sent.',
} as const;
export const dailyLossCopy = defineCopy('trade.dailyLoss', en);
