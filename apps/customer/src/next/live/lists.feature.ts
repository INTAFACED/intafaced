import type { Feature } from '../feature';

export default {
  name: 'Watchlist',
  called: ['lists', 'favourites', 'star', 'follow a market'],
  for: 'Keeps the markets a person follows, in lists they name, on every device.',
  never: ['Only the change is sent, so another tab loses nothing.', '“Star it” twice leaves it starred.'],
  reads: ['price'],
  changes: ['setup', 'selection'],
  panels: ['watchlist'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Lists.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#Watch' },
  code: [
    'apps/customer/src/next/live/lists.ts#createLists',
    'apps/customer/src/next/ui/desk/parts/Lists.tsx',
    'apps/customer/src/next/ui/desk/parts/Markets.tsx',
    'services/svc-identity/src/preferences/watchlists.ts',
  ],
  marks: ['createLists'],
  proof: ['apps/customer/src/next/live/lists.test.ts', 'apps/customer/src/next/live/lists-kept.test.ts'],
} satisfies Feature;
