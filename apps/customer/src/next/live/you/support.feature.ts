import type { Feature } from '../../feature';

export default {
  name: 'Help and support',
  called: ['support chat', 'live chat', 'support', 'contact', 'support ticket', 'write to us', 'help centre'],
  for: 'Answers a question or brings it to a person, also for somebody who can’t sign in.',
  never: [
    'The same letter sent twice is one letter.',
    'Staff see an account only while its owner lets them.',
    'A guest’s link opens that one letter and nothing else.',
  ],
  reads: ['account'],
  changes: ['message', 'permission'],
  rooms: ['help'],
  does: ['person:write to us', 'rest:ask a person', 'rest:write', 'rest:let them look', 'rest:close talk', 'rest:rate'],
  on: { desktop: 'apps/customer/src/next/ui/you/letters.tsx', phone: 'apps/customer/src/next/ui/you/letters.tsx' },
  code: [
    'apps/customer/src/next/live/you/letters.ts',
    'apps/customer/src/next/live/door/guest-letter.ts',
    'apps/customer/src/next/live/rest/help.ts',
    'apps/customer/src/next/ui/you/letters.tsx',
    'services/svc-support/src',
  ],
  proof: [
    'apps/customer/src/next/live/you/letters.test.ts',
    'apps/customer/src/next/live/door/guest-letter.test.ts',
    'services/svc-support/src/read-grants.test.ts',
  ],
} satisfies Feature;
