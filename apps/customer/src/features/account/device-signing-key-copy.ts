import { defineCopy } from '../../shared/i18n';

const messages = {
  title: 'Signing key on this device',
  body: 'With a signing key, this device also signs each change to a withdrawal or payout address, each new trading key, each new-device approval and each recovery change. It signs twice, with ML-DSA-65, which a future quantum computer cannot break, and with P-256, and both signatures must check out. Your passkey or authenticator code is still asked for as well.',
  notTrusted: 'This session is not on a trusted device, so no signing key can be added here.',
  none: 'This device has no signing key. It confirms as it always has.',
  held: 'This device holds a signing key, made {time}. Fingerprint {fingerprint}.',
  heldElsewhere:
    'This device has a signing key, made {time}, but this browser does not hold it. Confirmations of the actions above are refused here until you remove this device and sign in again.',
  make: 'Make a signing key',
  makeTitle: 'Make a signing key for this device',
  makeBody: 'The key is made and kept in this browser. Only its public halves are sent. Confirm it is you to add it.',
  made: 'Signing key added. This device now signs the actions above.',
  noStore: 'This browser cannot keep a key (its site storage is off or full), so no key was made.',
  otpField: '6-digit code from your authenticator app',
  withCode: 'Confirm with code',
  withPasskey: 'Confirm with a passkey',
  cancel: 'Cancel',
  working: 'Working…',
  invalidOtp: 'Enter the 6-digit code from your authenticator app.',
  'identity.device_key_exists': 'This device already holds a signing key. Remove the device and sign in again to make a new one.',
  'identity.device_key_invalid': 'That key could not be checked. Make a new one.',
  'identity.device_not_trusted': 'Add a signing key from a session on a trusted device.',
} as const;

export const deviceSigningKeyCopy = defineCopy('account-device-signing-key', messages);
