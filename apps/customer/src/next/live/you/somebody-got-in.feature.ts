import type { Feature } from '../../feature';

export default {
  name: 'Somebody got in',
  called: ['hacked', 'freeze my account', 'stolen', 'panic', 'unknown sign in', 'suspicious'],
  for: 'Stops a stranger: freezes the account, ends their access and walks through what they could have changed.',
  never: [
    'Freezing needs no proof; opening again does.',
    'It never keeps the owner from closing a trade.',
    'What a freeze doesn’t stop is said.',
  ],
  reads: ['account', 'position', 'order'],
  changes: ['account', 'permission'],
  does: [
    'person:that was me',
    'person:let in',
    'person:freeze',
    'person:ask to unfreeze',
    'person:unfreeze',
    'person:someone got in',
    'person:looked over',
    'person:tell of stolen money',
  ],
  on: { desktop: 'apps/customer/src/next/ui/you/left.tsx', phone: 'apps/customer/src/next/ui/you/left.tsx' },
  code: [
    'apps/customer/src/next/live/you/acts.ts',
    'apps/customer/src/next/live/you/left-standing.ts',
    'apps/customer/src/next/ui/you/left.ts',
    'apps/customer/src/next/ui/you/left.tsx',
    'apps/customer/src/next/ui/you/letters.tsx',
    'services/svc-identity/src/auth/panic-revoke.ts',
    'services/svc-identity/src/auth/self-freeze-lift.ts',
  ],
  proof: [
    'apps/customer/src/next/live/you/you.test.ts',
    'apps/customer/src/next/ui/you/left.test.ts',
    'services/svc-identity/src/auth/self-freeze.pg.test.ts',
    'services/svc-protocol/src/embedded-wallet/while-paused.test.ts',
    'services/svc-trade/src/venue/close-while-frozen.test.ts',
    'apps/customer/tests/real-app/next-frozen.pw.mjs',
  ],
} satisfies Feature;
