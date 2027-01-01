import type { Feature } from '../feature';

export default {
  name: 'Security page',
  called: ['security page', 'is it safe', 'what protects my money', 'how safe'],
  for: 'Tells anybody what protects their money and data here, and where that ends.',
  never: [
    'A protection stands there only while a test holds it: the test is named beside it.',
    'Nothing planned stands there.',
    'Where it ends is said as plainly as what protects.',
  ],
  on: { desktop: 'apps/customer/src/next/open/security.tsx', phone: 'apps/customer/src/next/open/security.tsx' },
  code: ['apps/customer/src/next/open/security-lines.ts', 'apps/customer/src/next/open/index.tsx'],
  proof: ['apps/customer/src/next/open/lines.test.ts'],
} satisfies Feature;
