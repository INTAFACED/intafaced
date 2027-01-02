import type { Feature } from '../../../feature';

export default {
  name: 'Positions',
  called: ['open trades', 'what is open', 'holdings in trading', 'right click', 'context menu'],
  for: 'Shows every open trade with its result, stop and forced close, and leads to closing, protecting or turning it.',
  never: ['Side, size and entry are the exchange’s.', 'What was open at the last visit is only for looking.'],
  note: 'A right click or the menu key on a row of Positions, Open orders or the Watchlist opens what its buttons do. Not while watching.',
  reads: ['position', 'protection', 'price', 'order'],
  changes: ['selection', 'ticket'],
  panels: ['positions'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ledger.tsx', phone: 'apps/customer/src/next/ui/columns/coin.tsx#Yours' },
  code: [
    'apps/customer/src/next/ui/desk/parts/Ledger.tsx',
    'apps/customer/src/next/ui/desk/parts/RowMenu.tsx',
    'apps/customer/src/next/ui/desk/parts/RowMenuList.tsx',
    'apps/customer/src/next/live/account.ts#positions',
    'apps/customer/src/next/ui/desk/parts/LastVisit.tsx',
    'apps/customer/src/next/ui/columns/coin.tsx',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/parts/row-menu.test.tsx',
    'apps/customer/src/next/ui/desk/parts/last-visit.test.tsx',
    'apps/customer/src/next/live/position-share.test.ts',
    'apps/customer/tests/real-app/next-held-venue.pw.mjs',
  ],
} satisfies Feature;
