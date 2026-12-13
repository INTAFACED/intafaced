import { defineCopy } from '../../shared/i18n';

const messages = {
  title: 'I forgot my handle',
  body: 'We email it to the address on your account.',
  never: 'We never say here whether an account exists',
  neverSub: 'If one does, its handle is on its way.',
  sentTitle: 'Check your email',
  emailField: 'Email address for your handle',
  send: 'Email me my handle',
  sending: 'Sending…',
  sent: 'If an account uses {email}, its handle is on its way.',
  invalidEmail: 'Enter the email address on your account.',
  off: 'Handle recovery is switched off: its settings are not published. Nothing was sent. Contact Support and a person will help you.',
} as const;

export const handleRecoveryCopy = defineCopy('public-handle-recovery', messages);
