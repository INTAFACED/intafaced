import type { Feature } from '../../feature';

export default {
  name: 'Changed recipient address',
  called: ['different wallet', 'changed recipient', 'not the address of last time'],
  for: 'The review says when a recipient’s address changed since last time, and when a request has had its dollars already.',
  never: [
    'What this device saw arrive is never taken back by a later answer of the service.',
    'What is compared is the address that is signed.',
    'No transfer settles a request by itself.',
    'The very first one says nothing.',
  ],
  note: 'After a sign-out or elsewhere the network’s list says it, if it can be read.',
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
