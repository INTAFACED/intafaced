import type { Feature } from '../../feature';

export default {
  name: 'Everything you can do',
  called: ['more', 'all features', 'apps', 'rooms', 'menu'],
  for: 'Lists every room there is, each with what it does for the person.',
  never: ['A room that is off isn’t offered as open.'],
  reads: ['setup', 'account'],
  rooms: ['more'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/phone.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/things.ts',
    'apps/customer/src/next/live/rooms/index.ts',
    'apps/customer/src/next/plug/more.ts',
    'apps/customer/src/next/base/next-door.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/things.test.tsx',
    'apps/customer/src/next/live/rooms/rooms.test.ts',
    'apps/customer/src/next/ui/you/next-door.test.tsx',
  ],
} satisfies Feature;
