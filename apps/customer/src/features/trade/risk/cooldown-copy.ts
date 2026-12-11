import { defineCopy } from '../../../shared/i18n';

const en = {
  heading: 'Cool down after a loss',
  span: { one: '{count} minute', other: '{count} minutes' },
  intro:
    'After a close that loses money, less fees, as the venue reports it, new opening orders wait for the minutes you choose. Closing, stops, targets and cancels are never held.',
  ruleUnread:
    'Your cool-down after a loss could not be read just now, so whether it is on is not known here. Every order is still checked against it.',
  off: 'Off',
  onAdvisory: 'On: warn me for {span} after a losing close',
  onBlocking: 'On: stop new trades for {span} after a losing close',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  modeLabel: 'After a losing close',
  warnMe: 'Warn me',
  stopNew: 'Stop new trades',
  minutesLabel: 'Minutes',
  minutesHint: 'Whole minutes, from 1 to 1440, as you choose.',
  minutesInvalid: 'Write the minutes as a whole number from 1 to 1440.',
  save: 'Save',
  saving: 'Saving',
  cancel: 'Cancel',
  cooling: 'Cooling down: a close at {at} lost money. New opening orders are held until {ends}.',
  pendingHeading: 'Waiting 24 hours',
  pendingTerms: 'Asked: {terms}. Takes effect at {time}.',
  pendingOff: 'Asked: turn the cool-down off. Takes effect at {time}.',
  pendingUntil: 'Until then {terms} still holds.',
  termsAdvisory: 'warn me for {span}',
  termsBlocking: 'stop new trades for {span}',
  savedNow: 'Saved. It applies now.',
  savedWaits: 'Saved. It loosens your cool-down, so it waits 24 hours, until {time}.',
  saveFailed: 'Not saved: {detail}',
  confirmHeading: 'You are cooling down after a loss',
  confirmBody: 'A close at {at} lost money; your cool-down of {span} runs until {ends}.',
  confirmAccept: 'Open it anyway, inside my cool-down after a loss',
  refusedHeading: 'Stopped by your cool-down after a loss',
  refusedBody:
    'A close at {at} lost money, so this opening order was refused under your cool-down of {span}. Nothing was sent. The cool-down ends at {ends}.',
  refusedUnread:
    'Your closes could not be read, so your cool-down of {span} could not be checked and this opening order was refused. Nothing was sent.',
} as const;
export const cooldownCopy = defineCopy('trade.lossCooldown', en);
