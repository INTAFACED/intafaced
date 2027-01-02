import type { Feature } from '../../../feature';

export default {
  name: 'Indicator sets',
  called: ['chart templates', 'indicator template', 'save my indicators'],
  for: 'Saves the indicators on a chart under a name, such as “breakout”, and puts them on any other chart in two presses, or on every chart of the desk.',
  never: [
    'A chart holds its own copy: changing or removing a set changes no chart.',
    'A set this version can’t read in full isn’t shown smaller, and stays kept.',
  ],
  note: 'It stands above the list under Indicators, and follows the person with the rest of the setup.',
  changes: ['setup'],
  reads: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Sets.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx#StudyMenu' },
  code: ['apps/customer/src/next/ui/desk/chart/Sets.tsx#Sets', 'apps/customer/src/next/ui/desk/chart/chart-sets.ts#setsOf'],
  marks: ['chart-sets', 'ChartSet'],
  proof: ['apps/customer/src/next/ui/desk/chart/chart-sets.test.ts'],
} satisfies Feature;
