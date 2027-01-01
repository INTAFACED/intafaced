import type { Feature } from '../../feature';

export default {
  name: 'That was weird',
  called: ['weird', 'report a problem', 'feedback', 'tell us', 'something is wrong', 'rewind'],
  for: 'One sentence typed into Search tells us that something felt wrong, with the place and the moment, and the person goes on trading.',
  never: [
    'No word of it becomes an order, and nothing covers a trade.',
    '“Sent” only once it has arrived.',
    'No password, card, key or link is written down, and nothing of it in public.',
    'Whoever is recorded is told where they come in.',
  ],
  note: 'Where no page around the app takes it, it is a letter to Support.',
  reads: ['account'],
  changes: ['message'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Commands.tsx', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: [
    'apps/customer/src/next/base/felt.ts#send',
    'apps/customer/src/next/base/felt-here.ts',
    'apps/customer/src/next/base/command/felt.ts#feltRow',
    'apps/customer/src/next/ui/said.ts',
    'tooling/beta/beta-felt.mjs',
    'tooling/beta/beta-tell.mjs',
    'tooling/beta/beta-front.mjs',
  ],
  marks: ['feltRow'],
  proof: ['apps/customer/src/next/base/command/felt.test.ts', 'tooling/beta/beta-felt.test.mjs', 'tooling/beta/beta-tell.test.mjs'],
} satisfies Feature;
