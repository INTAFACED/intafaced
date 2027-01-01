import type { Feature } from '../../../feature';

export default {
  name: 'What happened while away',
  called: ['away', 'what did i miss', 'since last visit'],
  for: 'Tells what filled, closed or changed since somebody last looked.',
  never: ['It says from when to when, and names what couldn’t be read.'],
  reads: ['order', 'position', 'result'],
  on: { desktop: 'apps/customer/src/next/ui/desk/after/Away.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#While' },
  code: [
    'apps/customer/src/next/ui/desk/after/Away.tsx',
    'apps/customer/src/next/ui/glass/since.ts',
    'apps/customer/src/next/live/last-picture.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/after/memory.test.ts',
    'apps/customer/src/next/ui/desk/after/missed.test.ts',
    'apps/customer/src/next/ui/glass/since.test.tsx',
  ],
} satisfies Feature;
