import type { Feature } from '../../feature';

export default {
  name: 'Close the account or take the data',
  called: ['delete account', 'close account', 'export data', 'download my data', 'gdpr'],
  for: 'Closes an account once nothing is open in it.',
  never: ['What couldn’t be read keeps the account open.', 'It looks again on the day.', 'Money and wallet stay theirs.'],
  note: 'Handing somebody all of their data isn’t built: no screen offers it and no service answers it.',
  reads: ['account', 'balance', 'position', 'order', 'idea'],
  changes: ['account'],
  does: ['person:close account', 'person:keep account', 'person:take my data'],
  on: { desktop: 'apps/customer/src/next/ui/you/closing.tsx', phone: 'apps/customer/src/next/ui/you/closing.tsx' },
  code: [
    'apps/customer/src/next/live/you/closing.ts',
    'apps/customer/src/next/ui/you/closing.tsx',
    'services/svc-identity/src/closure/closure-service.ts',
  ],
  proof: ['apps/customer/src/next/live/you/closing.test.ts', 'services/svc-identity/src/closure/account-closure.pg.test.ts'],
} satisfies Feature;
