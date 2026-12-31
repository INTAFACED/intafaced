import type { Feature } from '../../feature';

export default {
  name: 'Own words',
  called: ['short word', 'saved command', 'macro', 'alias'],
  for: 'Saves a command or a trade under a word of the person’s own, with blanks to fill in.',
  never: ['A word opens a review, it never sends.', 'It never keeps an address, a key or an amount to pay out.'],
  reads: ['setup'],
  changes: ['setup', 'ticket'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Commands.tsx', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: ['apps/customer/src/next/base/command/mine.ts', 'apps/customer/src/next/base/command/lines.ts'],
  proof: ['apps/customer/src/next/base/command/named.test.ts', 'apps/customer/src/next/base/command/own-money.test.ts'],
} satisfies Feature;
