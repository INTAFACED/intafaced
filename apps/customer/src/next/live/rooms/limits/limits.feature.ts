import type { Feature } from '../../../feature';

export default {
  name: 'What can leave',
  called: ['daily limit', 'spending limit', 'stop payments', 'what is still signed', 'what a payment was for'],
  for: 'Limits the most a person pays in a day, lists what can still go, stops new payments.',
  never: [
    'What was signed can still go after “stop”, and stands there until it can’t.',
    'A lower limit holds at once, a higher one 24 hours after its owner could hear of it.',
    '“Stopped” is said only once the service has it.',
    'While frozen nobody raises it; “Can still go” lists only what nothing holds.',
    'What a payment was for reads “not known” when it isn’t, and its line stays.',
  ],
  reads: ['spendable', 'transfer'],
  changes: ['transfer'],
  rooms: ['my/limits'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/limits/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/limits/phone.tsx' },
  decides: ['leftIn', 'withDay'],
  code: [
    'apps/customer/src/next/live/rooms/limits/index.ts',
    'apps/customer/src/next/plug/rooms/limits.ts',
    'apps/customer/src/next/ui/rooms/limits/parts.tsx',
    'apps/customer/src/next/ui/glass/what-for.tsx',
    'apps/customer/src/next/base/raise.ts',
    'apps/customer/src/next/ui/pay/limit-words.ts',
    'services/svc-money/src/payers.ts',
    'packages/money-contract/src/rules.ts#leftIn',
    'packages/money-contract/src/rules.ts#withDay',
  ],
  proof: [
    'apps/customer/src/next/live/rooms/limits/limits.test.ts',
    'apps/customer/src/next/ui/rooms/limits/frozen.test.tsx',
    'apps/customer/src/next/ui/pay/raise.test.tsx',
    'services/svc-protocol/src/embedded-wallet/what-leaves.test.ts',
    'services/svc-money/test/day.test.ts',
    'services/svc-money/test/laws.test.ts',
  ],
} satisfies Feature;
