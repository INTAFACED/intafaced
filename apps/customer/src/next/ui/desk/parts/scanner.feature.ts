import type { Feature } from '../../../feature';

export default {
  name: 'Scanner and saved scans',
  called: ['scan', 'screener', 'saved scan', 'watch a scan', 'scan alert', 'filter markets', 'morning breakouts', 'open interest change'],
  for: 'Ranks every market by strength, volume, funding, RSI and more, and keeps the conditions under a name.',
  never: [
    'A condition that can’t be read is no match and no miss.',
    'Opening a scan reads the market of now and leaves the order alone.',
    'A rule from another version is named, never dropped.',
    'A gap in noted open interest is never filled in or shown as zero.',
  ],
  note: 'A watched scan runs only while this desk is open. Our service doesn’t know scans.',
  reads: ['price', 'setup', 'position'],
  changes: ['setup', 'selection'],
  panels: ['scanner'],
  code: [
    'apps/customer/src/next/ui/desk/parts/Scanner.tsx',
    'apps/customer/src/next/ui/desk/parts/scans.ts#settled',
    'apps/customer/src/next/ui/desk/parts/scanner-rules.ts',
    'apps/customer/src/next/ui/desk/parts/scan-watch.ts',
    'apps/customer/src/next/ui/desk/parts/scan-charts.ts',
    'packages/venue-practice/src/interest-file.ts',
    'services/svc-trade/src/venue/open-interest.ts',
    'services/svc-trade/src/venue/venue-day-lines.ts#hourlyRsiOf',
  ],
  marks: ['useScanWatch', 'scanner-rules'],
  proof: [
    'apps/customer/src/next/ui/desk/parts/scans.test.ts',
    'apps/customer/src/next/ui/desk/parts/scanner.test.ts',
    'packages/venue-practice/src/interest-file.test.ts',
    'services/svc-trade/src/venue/open-interest.test.ts',
    'services/svc-trade/src/venue/venue-day-lines.test.ts',
    'apps/customer/src/next/ui/desk/parts/scan-watch.test.ts',
    'apps/customer/src/next/ui/desk/search-scans.test.tsx',
  ],
} satisfies Feature;
