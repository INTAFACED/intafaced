import type { Feature } from '../../../feature';

export default {
  name: 'Linked panels',
  called: ['groups', 'link panels', 'linked to', 'sends a market to', 'follow the same market'],
  for: 'Panels with the same number change market together, so research never moves the order.',
  never: ['Group 1 is the order’s. Only a pick meant for it changes it.', 'Hovering changes nothing.'],
  note: 'History, Funding and a chosen position turn the desk whatever their group says.',
  reads: ['setup'],
  changes: ['selection'],
  on: { desktop: 'apps/customer/src/next/ui/desk/boxes/BoxMenu.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/boxes/kinds.ts#sends',
    'apps/customer/src/next/ui/desk/boxes/BoxMenu.tsx',
    'apps/customer/src/next/ui/desk/boxes/Boxes.tsx',
  ],
  proof: ['apps/customer/src/next/ui/desk/boxes/list-target.test.tsx'],
} satisfies Feature;
