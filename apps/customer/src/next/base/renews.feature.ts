import type { Feature } from '../feature';

export default {
  name: 'An old page renews itself',
  called: ['new version', 'update', 'stale page', 'reload', 'refresh', 'old version'],
  for: 'A page that stood open for long loads today’s version when nobody would notice, and stands as it did.',
  never: [
    'It never renews over a half-written order, an open window, an order or payment without its answer, or a hand on the page.',
    'Nothing is sent because a page renewed.',
  ],
  note: 'Whoever adds something that lives in the page alone says so with `staysFor`, or brings it along with `takesAlong`.',
  on: { desktop: 'apps/customer/src/next/front.tsx', phone: 'apps/customer/src/next/front.tsx' },
  code: ['apps/customer/src/next/base/renews.ts', 'apps/customer/src/next/base/renewing.ts', 'apps/customer/src/app/newer.ts'],
  proof: ['apps/customer/src/next/base/renews.test.ts'],
} satisfies Feature;
