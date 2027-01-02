import type { Feature } from '../feature';

export default {
  name: 'Open in TradingView',
  called: ['tradingview', 'trading view'],
  for: 'Opens the market on our chart in the person’s own TradingView, in a new tab and with the same candles.',
  never: [
    'A market without a sure counterpart there has no link: a wrong chart is worse than none.',
    'Nothing of theirs is loaded here, and the link carries nothing about the person.',
  ],
  note: '`node tooling/charts/tradingview.mjs` makes the table of markets. TradingView doesn’t document the candle size in this address.',
  reads: ['selection'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Menus.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx' },
  code: [
    'apps/customer/src/next/base/tradingview.ts',
    'apps/customer/src/next/base/tradingview-markets.ts',
    'tooling/charts/tradingview.mjs',
  ],
  proof: ['apps/customer/src/next/base/tradingview.test.ts', 'apps/customer/src/next/ui/phone/study-menu.test.tsx'],
} satisfies Feature;
