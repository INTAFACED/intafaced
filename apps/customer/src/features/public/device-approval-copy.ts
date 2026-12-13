import { defineCopy } from '../../shared/i18n';

const messages = {
  title: 'Authorise this device',
  intro: 'This browser is new to your account. Approve it once.',
  approveThere: 'Approve on another device',
  approveWhere: 'Security, Trusted devices',
  waiting: 'Waiting',
  digits: '6 digits',
  orCode: 'Or enter the mailed code',
  mailed: 'We emailed a 6-digit code to the address on your account.',
  unmailed:
    'Email delivery is switched off in this build, so no code was sent. Approve this sign-in from a device where you are already signed in: Account, Security, Trusted devices.',
  code: 'Device code from the email',
  approve: 'Approve this device',
  checking: 'Checking…',
  continue: 'Continue',
  cancel: 'Start over',
  expires: 'This request runs out at {time}.',
  positions: 'Any open positions keep running',
  positionsSub: 'They live on the venue, not on this browser.',
  codeMissing: 'Enter the 6-digit code from the email.',
  'auth.code_invalid': 'That code is not right. Check the newest email.',
  'auth.code_expired': 'This request has run out. Start over and sign in again.',
  'auth.too_many_attempts': 'Too many wrong codes. Start over and sign in again for a new code.',
  'auth.device_authorisation_invalid': 'This request is no longer valid. Start over and sign in again.',
  'auth.device_authorisation_used': 'This request was already used. Start over and sign in again.',
  'auth.device_authorisation_pending': 'Waiting for approval. Approve it on your other device, or enter the emailed code.',
} as const;

export const deviceApprovalCopy = defineCopy('public-device-approval', messages);
