import { defineCopy } from '../../shared/i18n';

const messages = {
  title: 'Confirm your email address',
  intro: 'Press Confirm to prove this address is yours. The link works once.',
  confirm: 'Confirm',
  confirming: 'Confirming…',
  doneTitle: 'Your email address is verified',
  doneBody: 'You can close this page, or go back to your account.',
  toAccount: 'Go to Account',
  newLink: 'Send a new link',
  sending: 'Sending…',
  expiredBody: 'It has expired: a link runs out after a while.',
  usedBody: 'It works once, and it was used already.',
  verifiedBody: 'It was used already and your address is verified, so there is nothing more to do.',
  sentTitle: 'Check your email',
  sentBody: 'If this address can receive mail, a new link is on its way. It works once.',
  tooSoon: 'A link was sent a moment ago. Ask again in {seconds} s.',
  tooMany: 'You asked for several links already. Ask again in {minutes} min.',
  wait: 'You asked a moment ago. Wait a while, then ask again.',
  mailOff: 'Email delivery is switched off in this build, so no link can be sent.',
  unwired: 'Email confirmation is switched off in this build, so this link cannot be checked.',
} as const;

export const confirmEmailCopy = defineCopy('public-confirm-email', messages);
