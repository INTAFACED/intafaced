import { defineCopy } from '../../shared/i18n';

const messages = {
  body: 'You are signed in, and your money stays where it is.',
  stops: 'While the freeze holds, you cannot:',
  stopsNothing: 'This freeze stops nothing else on your account.',
  since: 'Frozen on {date}.',
  liftAt: 'You can reactivate it yourself from {date}, in Security, with your authenticator code or a passkey.',
  liftNow: 'The waiting time has passed. You can reactivate it now in Security, with your authenticator code or a passkey.',
  liftAsk: 'To reactivate it, ask in Security. Every contact on your account is told, a waiting time passes, and you set a new password.',
  liftAsked: 'You asked to reactivate it. You can finish from {date}, in Security, once you have set a new password.',
  security: 'Reactivate in Security',
  continue: 'Continue',
} as const;

export const frozenByYouCopy = defineCopy('public-frozen-by-you', messages);
