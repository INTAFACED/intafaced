import type { Feature } from '../../feature';

export default {
  name: 'Get back in',
  called: ['forgot password', 'recovery', 'reset', 'locked out', 'lost phone', 'frozen account'],
  for: 'Brings back somebody who lost a password, handle, authenticator or access, slowly enough to stop a thief.',
  never: [
    'The waiting time and the mail that can stop it are the protection.',
    'An unknown address reads like any other.',
    'A link does nothing before it is pressed.',
  ],
  reads: ['account'],
  changes: ['account', 'permission'],
  does: [
    'person:forgot password',
    'person:set a new password',
    'person:forgot handle',
    'person:lost my second step',
    'person:use the link',
    'person:appeal',
  ],
  on: { desktop: 'apps/customer/src/next/ui/door/back-in.tsx', phone: 'apps/customer/src/next/ui/door/back-in.tsx' },
  code: [
    'apps/customer/src/next/live/door/back-in.ts',
    'apps/customer/src/next/live/door/mail-links.ts',
    'apps/customer/src/next/ui/door/back-in.tsx',
    'services/svc-identity/src/auth/recovery-claim-verify.ts',
  ],
  proof: [
    'apps/customer/src/next/live/door/mail-links.test.ts',
    'apps/customer/tests/real-app/next-mail.pw.mjs',
    'apps/customer/tests/real-app/next-frozen.pw.mjs',
  ],
} satisfies Feature;
