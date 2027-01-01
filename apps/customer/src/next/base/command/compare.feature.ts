import type { Feature } from '../../feature';

export default {
  name: 'Compare markets',
  called: ['compare btc eth', 'versus', 'btc vs eth'],
  for: 'Puts two to four markets beside each other over the same time.',
  never: ['Both are measured between the same moments.', 'Back restores the question and the market before it.'],
  reads: ['price'],
  changes: ['selection'],
  on: { desktop: 'apps/customer/src/next/ui/desk/ChartPreview.tsx', phone: 'apps/customer/src/next/ui/phone/compared.ts' },
  code: [
    'apps/customer/src/next/base/command/several.ts',
    'apps/customer/src/next/ui/desk/ChartPreview.tsx',
    'apps/customer/src/next/ui/phone/compared.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/compare.test.tsx',
    'apps/customer/src/next/ui/glass/compared.test.tsx',
    'apps/customer/src/next/ui/phone/compared.test.tsx',
  ],
} satisfies Feature;
