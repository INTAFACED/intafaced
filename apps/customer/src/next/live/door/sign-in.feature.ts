import type { Feature } from '../../feature';

export default {
  name: 'Sign in and sign up',
  called: ['2fa code', 'login', 'sign up', 'register', 'password', 'passkey', 'code by mail', 'connect wallet', 'create account'],
  for: 'Lets somebody in with a mail code, password, passkey or wallet, and makes an account.',
  never: [
    'A refusal never tells whether an address has an account.',
    'What was typed is held five minutes at most, and no screen can read it.',
    'A second step can’t be skipped.',
  ],
  reads: ['setup'],
  changes: ['account', 'permission'],
  rooms: ['door'],
  does: [
    'person:open',
    'person:leave',
    'person:step back',
    'person:send a code',
    'person:send it again',
    'person:enter the code',
    'person:use a password',
    'person:use a passkey',
    'person:use a wallet',
    'person:second step',
    'person:tell about you',
    'person:accept the invite',
  ],
  on: { desktop: 'apps/customer/src/next/ui/door/index.tsx', phone: 'apps/customer/src/next/ui/door/index.tsx' },
  code: [
    'apps/customer/src/next/live/door/index.ts',
    'apps/customer/src/next/plug/person.ts',
    'apps/customer/src/next/ui/door/index.tsx',
    'apps/customer/src/next/ui/glass/door.tsx',
    'apps/customer/src/shared/passkeys-here.ts',
    'services/svc-identity/src/auth/auth-service.ts',
  ],
  proof: [
    'apps/customer/src/next/live/door/door.test.ts',
    'apps/customer/src/next/ui/glass/door.test.tsx',
    'apps/customer/tests/real-app/next-door.pw.mjs',
    'apps/customer/tests/real-app/next-codes.pw.mjs',
  ],
} satisfies Feature;
