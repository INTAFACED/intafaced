import { defineCopy } from '../../../shared/i18n';

const en = {
  heading: 'Trade limit',
  orders: { one: '{count} opening order', other: '{count} opening orders' },
  intro:
    'At most the opening orders you choose in any hour and in the day (UTC), as the venue lists them since you turned the limit on. Closing, stops, targets and cancels are never counted or held.',
  ruleUnread:
    'Your trade limit could not be read just now, so whether it is on is not known here. Every order is still checked against it.',
  off: 'Off',
  onAdvisory: 'On: warn me past {caps}',
  onBlocking: 'On: stop new trades past {caps}',
  capHour: '{orders} an hour',
  capDay: '{orders} a day',
  capsBoth: '{hour} or {day}',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  modeLabel: 'Past the limit',
  warnMe: 'Warn me',
  stopNew: 'Stop new trades',
  perHourLabel: 'Opening orders an hour',
  perDayLabel: 'Opening orders a day',
  capsHint:
    'Whole numbers from 1 to 1000, as you choose; leave one empty to have no cap there. For example, 3 an hour and 10 a day: an example only, not a default.',
  capsInvalid: 'Write each as a whole number from 1 to 1000, and set at least one.',
  save: 'Save',
  saving: 'Saving',
  cancel: 'Cancel',
  counted: 'In the last hour: {hour}. Today: {day}. The day resets at {resets}.',
  countUnread: 'Your orders could not be read from the venue just now, so the count is not known here.',
  pendingHeading: 'Waiting 24 hours',
  pendingTerms: 'Asked: {terms}. Takes effect at {time}.',
  pendingOff: 'Asked: turn the trade limit off. Takes effect at {time}.',
  pendingUntil: 'Until then {terms} still holds.',
  termsAdvisory: 'warn me past {caps}',
  termsBlocking: 'stop new trades past {caps}',
  savedNow: 'Saved. It applies now.',
  savedWaits: 'Saved. It loosens your trade limit, so it waits 24 hours, until {time}.',
  saveFailed: 'Not saved: {detail}',
  confirmHeading: 'You are at your trade limit',
  confirmHour: '{count} placed in the last hour, against your limit of {limit} an hour. The hour clears at {clears}.',
  confirmDay: '{count} placed today, against your limit of {limit} a day. The day resets at {clears}.',
  confirmAccept: 'Open it anyway, past my trade limit',
  refusedHeading: 'Stopped by your trade limit',
  refusedHour:
    '{count} placed in the last hour, against your limit of {limit} an hour, so this opening order was refused. Nothing was sent. The hour clears at {clears}.',
  refusedDay:
    '{count} placed today, against your limit of {limit} a day, so this opening order was refused. Nothing was sent. The day resets at {clears}.',
  refusedPast: 'This opening order passes your trade limit, so it was refused. Nothing was sent.',
  refusedUnread:
    'Your orders could not be read from the venue, so your trade limit could not be checked and this opening order was refused. Nothing was sent.',
} as const;
export const tradeLimitCopy = defineCopy('trade.tradeLimit', en);
