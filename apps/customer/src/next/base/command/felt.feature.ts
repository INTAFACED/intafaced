import type { Feature } from '../../feature';

export default {
  name: 'That was weird',
  called: ['weird', 'feedback button', 'feedback shortcut', 'report a problem', 'tell us', 'something is wrong', 'rewind'],
  for: 'Feedback beside the search, or a sentence typed into it, tells us what felt wrong, with the moment and the screen.',
  never: [
    'Nothing said or typed becomes an order.',
    '“Sent” only once it has arrived, and nothing unsent is lost.',
    'No password, card or key is written down, and nothing of it in public.',
    'Whoever is recorded is told.',
  ],
  note: 'The button is there only where the page around the app takes feedback. Elsewhere the sentence is a letter to Support.',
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
    'apps/customer/src/next/base/command/felt.test.ts',
    'tooling/beta/beta-felt.test.mjs',
    'tooling/beta/beta-tell.test.mjs',
  ],
} satisfies Feature;
