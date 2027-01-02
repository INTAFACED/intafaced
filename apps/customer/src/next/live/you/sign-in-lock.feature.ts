import type { Feature } from '../../feature';

export default {
  name: 'Lock on sign-in changes',
  called: ['security lock', 'unlock sign-in', 'sign-in changes are locked'],
  for: 'Says whether every change to signing in is locked, by whom and until when, and lets its owner ask to end it.',
  never: [
    'Unlocking is offered only for the person’s own lock: not for Support’s, an unread one or a frozen account.',
    'Only the service says when the lock ends.',
  ],
  note: 'There is no button to set the lock yet.',
  reads: ['account'],
  changes: ['account', 'permission'],
  rooms: ['account'],
  does: ['person:lock changes', 'person:ask to unlock'],
  on: { desktop: 'apps/customer/src/next/ui/you/room.tsx', phone: 'apps/customer/src/next/ui/you/sheet.tsx' },
  code: [
    'apps/customer/src/next/base/sign-in-lock.ts',
    'apps/customer/src/next/live/you/facts.ts#lockOf',
    'apps/customer/src/next/ui/you/parts.tsx#LockLine',
    'services/svc-identity/src/auth/security-lock.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/you/sign-in-lock.test.tsx',
    'apps/customer/src/next/live/you/you.test.ts',
    'services/svc-identity/src/auth/who-ends-the-lock.pg.test.ts',
    'apps/customer/tests/real-app/next-codes.pw.mjs',
  ],
} satisfies Feature;
