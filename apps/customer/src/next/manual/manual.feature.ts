import type { Feature } from '../feature';

export default {
  name: 'Manual',
  called: ['help pages', 'documentation', 'docs', 'guide', 'how it works', 'question mark'],
  for: 'Explains a feature in plain words, in Search, beside what somebody is doing, and at an address of its own.',
  never: [
    'Opening a page leaves a half-written order as it is, and its keys reach nothing behind it.',
    'It says nothing that nobody checked in the app.',
    'Its pages load late.',
  ],
  note: 'Bold names have to stand in the app: `manual.test.ts` fails for one that is gone.',
  on: { desktop: 'apps/customer/src/next/manual/Sheet.tsx', phone: 'apps/customer/src/next/manual/Sheet.tsx' },
  code: [
    'apps/customer/src/next/manual/kinds.ts',
    'apps/customer/src/next/manual/pages',
    'apps/customer/src/next/manual/Read.tsx',
    'apps/customer/src/next/manual/alone.tsx',
    'apps/customer/src/next/base/manual.ts',
  ],
  proof: ['apps/customer/src/next/manual/manual.test.ts', 'apps/customer/src/next/base/manual.test.ts'],
} satisfies Feature;
