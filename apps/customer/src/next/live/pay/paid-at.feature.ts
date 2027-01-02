import type { Feature } from '../../feature';

export default {
  name: 'Known about a friend before paying',
  called: ['different wallet', 'another wallet', 'already sent', 'paid twice', 'friend’s address', 'last paid at'],
  for: 'The review of a payment to a friend says when it goes to another wallet than last time, and when they already got what they ask for.',
  never: [
    'What this device saw arrive is never taken back by a later answer of the service.',
    'The wallet that is compared is the one that is signed.',
    'A request is never marked as paid by a transfer.',
    'A first payment says nothing.',
  ],
  note: 'After a sign-out or on another device the wallet’s own list of transfers says it. Without one nothing is said.',
  reads: ['account'],
  changes: [],
  does: ['pay:pay', 'pay:repeat', 'pay:answer'],
  on: { desktop: 'apps/customer/src/next/ui/pay/glass.tsx', phone: 'apps/customer/src/next/ui/pay/phone.tsx' },
  decides: ['otherThanLast', 'sentSince'],
  code: [
    'apps/customer/src/next/live/pay/paid-at.ts',
    'apps/customer/src/next/live/pay/paid-at.ts#otherThanLast',
    'apps/customer/src/next/live/pay/paid-at.ts#sentSince',
    'apps/customer/src/next/live/pay/own-sent.ts',
    'apps/customer/src/next/ui/pay/before.tsx#Tells',
  ],
  proof: ['apps/customer/src/next/live/pay/paid-at.test.ts', 'apps/customer/src/next/ui/pay/faces.test.tsx'],
} satisfies Feature;
