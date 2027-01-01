import type { Feature } from '../../../feature';

export default {
  name: 'Technicals, hourly volume and performance',
  called: ['technicals', 'rsi', 'atr', 'relative strength', 'performance', 'hourly volume'],
  for: 'Reads finished candles: indicators over three intervals, volume by the hour, and strength against other markets.',
  never: [
    'Only closed candles count.',
    'A missing hour stays blank and out of every mean.',
    'Markets are compared between the same two moments.',
  ],
  reads: ['price', 'selection'],
  changes: ['selection'],
  panels: ['pulse', 'turnover', 'relative'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/ContextPanels.tsx', phone: 'not on the phone' },
  code: ['apps/customer/src/next/ui/desk/parts/ContextPanels.tsx', 'apps/customer/src/next/ui/desk/parts/market-context.ts'],
  proof: ['apps/customer/src/next/ui/desk/parts/market-context.test.ts'],
} satisfies Feature;
