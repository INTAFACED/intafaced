import type { Feature } from '../../feature';

export default {
  name: 'Welcome tour',
  called: ['way around', 'show me around', 'tour', 'intro', 'introduction', 'onboarding', 'first steps', 'welcome films', 'guide'],
  for: 'Shows whoever asks in a few short pictures what the app does, and ends at their own desk or Markets.',
  never: [
    'It can neither order nor sign.',
    'Continue, Back, Skip and Escape work at any moment, also when a film never comes.',
    'It never comes by itself: only from Search, or by a link that asks for it. A first visit has no tour.',
    'What is an example says so.',
  ],
  note: 'The desktop plays films, the phone draws its own pictures with prices of now.',
  reads: ['price', 'account'],
  on: { desktop: 'apps/customer/src/next/ui/around/index.tsx', phone: 'apps/customer/src/next/ui/phone-around/guide.ts' },
  code: [
    'apps/customer/src/next/ui/around/index.tsx',
    'apps/customer/src/next/base/around.ts',
    'apps/customer/src/next/ui/phone-around/guide.ts',
    'apps/customer/src/next/base/phone-around.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/around/index.test.tsx',
    'apps/customer/src/next/ui/around/first.test.tsx',
    'apps/customer/src/next/ui/phone-around/guide.test.ts',
  ],
} satisfies Feature;
