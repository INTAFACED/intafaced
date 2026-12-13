import { defineCopy } from '../../shared/i18n';

const messages = {
  link: 'I cannot sign in',
  title: 'I cannot sign in',
  intro: 'A person answers by email and checks it is you.',
  email: 'Your email address',
  happened: 'What happened',
  second: 'A second member of Support must approve the case',
  secondSub: 'The recovery link works once. Staff never see it.',
  answers: 'A person answers',
  send: 'Send request',
  sending: 'Sending…',
  missing: 'Enter your email address and what happened.',
  off: 'Email delivery is switched off in this build, so the request cannot be sent. Nothing was sent.',
  limited: 'Too many requests from this address. Nothing was sent. Try again later.',
  sentTitle: 'Check your email',
  sentBody: 'Press the link we sent to {email}. It opens your request, and a person answers there.',
  request: 'Request',
  requestValue: 'Opens from the link',
  linkUntil: 'Link works until',
  toSignIn: 'Go to sign in',
  recoverTitle: 'Recover your account',
  recoverIntro:
    'Press Recover to use the link Support sent. This removes your authenticator app and recovery codes and signs you out everywhere. The link works once.',
  recover: 'Recover',
  recovering: 'Recovering…',
  doneTitle: 'Your account is recovered',
  doneBody:
    'Your authenticator app and recovery codes were removed and every session ended. Sign in with your password, then set up a new authenticator app in Security.',
  signIn: 'Sign in',
  locked: 'Your account’s security lock holds, so it cannot be recovered until the lock ends.',
  unwired: 'Account recovery links are switched off in this build, so this link cannot be checked.',
} as const;

export const supportRecoveryCopy = defineCopy('public-support-recovery', messages);
