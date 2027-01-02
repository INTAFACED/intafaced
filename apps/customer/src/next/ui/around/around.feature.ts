import type { Feature } from '../../feature';

export default {
  name: 'Welcome tour',
  called: ['way around', 'show me around', 'tour', 'intro', 'introduction', 'onboarding', 'first steps', 'welcome films', 'guide'],
  for: 'Shows somebody new in a few short pictures what the app does, and ends at their own desk or Markets.',
  never: [
    'It can neither order nor sign.',
    'Continue, Back, Skip and Escape work at any moment, also when a film never comes.',
    'It comes by itself once: not at the next visit, and not to somebody who is signed in.',
    'What is an example says so.',
  ],
  note: 'Desktop plays films, the phone draws pictures with live prices. “Show me around” reopens it.',
  reads: ['price', 'account'],
  on: { desktop: 'apps/customer/src/next/ui/around/index.tsx', phone: 'apps/customer/src/next/ui/phone-around/guide.ts' },
  code: [
    'apps/customer/src/next/ui/around/index.tsx',
    'apps/customer/src/app/comes-new.ts#comesNew',
    'apps/customer/src/next/base/around.ts',
    'apps/customer/src/next/base/command/rows.ts#placesOf',
    'apps/customer/src/next/ui/phone-around/guide.ts',
    'apps/customer/src/next/base/phone-around.ts',
  ],
  decides: ['comesNew'],
  proof: [
    'apps/customer/src/next/base/around.test.ts',
    'apps/customer/src/next/ui/around/index.test.tsx',
    'apps/customer/src/next/ui/around/first.test.tsx',
    'apps/customer/src/next/ui/phone-around/guide.test.ts',
  ],
} satisfies Feature;
