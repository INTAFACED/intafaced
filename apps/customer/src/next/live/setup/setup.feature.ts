import type { Feature } from '../../feature';

export default {
  name: 'Your setup follows you',
  called: ['settings sync', 'desks on another computer', 'keep my layout'],
  for: 'Whoever signs in on another computer or phone finds their desks, charts, drawings, keys, scans and own words as they left them.',
  never: [
    'Only names in FOLLOWS leave the browser: never an order or its leverage, a permission or a key.',
    'Two computers never wipe each other: the newest change counts, piece by piece.',
    'The browser opens first and asks afterwards.',
  ],
  note: 'A new setting stays local until FOLLOWS and STAYS name it.',
  changes: ['setup'],
  reads: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/boxes/store.ts', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: [
    'apps/customer/src/next/live/setup/index.ts#createSetup',
    'apps/customer/src/next/live/setup/parts.ts#FOLLOWS',
    'packages/contracts/src/setup-preferences.ts#mergeSetup',
    'services/svc-identity/src/preferences/setup.ts#parseSetup',
  ],
  marks: ['createSetup', 'mergeSetup'],
  proof: ['apps/customer/src/next/live/setup/setup.test.ts', 'services/svc-identity/src/preferences/safe-money.test.ts'],
} satisfies Feature;
