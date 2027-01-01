import type { Feature } from '../../feature';

export default {
  name: 'Help and support',
  called: ['support chat', 'live chat', 'support', 'contact', 'support ticket', 'write to us', 'help centre'],
  for: 'Answers a question or brings it to a person, also for somebody who can’t sign in. They can close their letter and rate it once.',
  never: [
    'The same letter sent twice is one letter.',
    'A letter opens no balance to support without its owner’s yes for that letter.',
    'A guest’s link opens that one letter and nothing else.',
  ],
  note: 'No screen asks for that yes yet. Staff with operator permission look accounts up without it, and the page /security says so.',
  reads: ['account'],
  changes: ['message'],
  rooms: ['help'],
  does: ['person:write to us'],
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
