import type { Feature } from '../../feature';

export default {
  name: 'That was weird',
  called: ['weird', 'feedback button', 'feedback shortcut', 'report a problem', 'tell us', 'something is wrong', 'rewind'],
  for: 'Feedback beside the search, or a sentence typed into it, tells us what felt wrong, with the screen.',
  never: [
    'One button on every screen of the beta.',
    'Nothing said or typed becomes an order.',
    '“Sent” only once it has arrived, and nothing unsent is lost.',
    'No password, card or key is written down, and nothing of it in public.',
    'Whoever is recorded is told.',
  ],
  note: 'Outside the beta there is no button, and the sentence goes to Support. The record, the payout desk and the partner desk have the same button.',
  reads: ['account'],
  changes: ['message'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Commands.tsx', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: [
    'apps/customer/src/next/base/felt.ts#send',
    'apps/customer/src/next/base/felt-here.ts',
    'apps/customer/src/next/base/feedback.tsx',
    'apps/customer/src/next/base/command/felt.ts#feltRow',
    'apps/customer/src/next/ui/said.ts',
    'tooling/beta/beta-felt.mjs',
    'tooling/beta/beta-tell.mjs',
    'tooling/beta/beta-tell-page.js#isKey',
    'tooling/beta/beta-front.mjs',
  ],
  decides: ['isKey', 'feltRow'],
  marks: ['feltRow'],
  proof: [
    'tooling/beta/beta-tell-page.test.mjs#KeyT',
    'apps/customer/src/next/ui/phone/told.test.tsx',
    'apps/customer/src/next/base/command/felt.test.ts',
    'tooling/beta/beta-felt.test.mjs',
    'tooling/beta/beta-tell.test.mjs',
    'tooling/beta/beta-rooms.test.mjs',
  ],
} satisfies Feature;
