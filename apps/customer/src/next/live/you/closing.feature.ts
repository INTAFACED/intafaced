import type { Feature } from '../../feature';

export default {
  name: 'Close the account or take the data',
  called: ['delete account', 'close account', 'export data', 'download my data', 'gdpr'],
  for: 'Closes an account once nothing is open in it, and gives somebody their own data as files.',
  never: [
    'What couldn’t be read keeps the account open.',
    'It looks again on the day.',
    'Money and wallet stay theirs.',
    'Nobody gets a file about another person.',
  ],
  note: 'The files leave out documents somebody sent us and their saved desks, and the page says so. A part that can’t be read means no file.',
  reads: ['account', 'balance', 'position', 'order', 'idea'],
  changes: ['account'],
  does: ['person:close account', 'person:keep account'],
  on: { desktop: 'apps/customer/src/next/ui/you/closing.tsx', phone: 'apps/customer/src/next/ui/you/closing.tsx' },
  code: [
    'apps/customer/src/next/live/you/closing.ts',
    'apps/customer/src/next/ui/you/closing.tsx',
    'apps/customer/src/next/live/you/my-data.ts',
    'apps/customer/src/next/ui/you/my-data.tsx',
    'services/svc-identity/src/closure/closure-service.ts',
  ],
  proof: [
    'apps/customer/src/next/live/you/closing.test.ts',
    'apps/customer/src/next/live/you/my-data.test.ts',
    'services/svc-identity/src/closure/account-closure.pg.test.ts',
  ],
} satisfies Feature;
