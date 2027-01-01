import type { Feature } from '../../feature';

export default {
  name: 'Ideas that trade by themselves',
  called: ['autopilot', 'bot', 'automated trading', 'strategy run', 'stop everything', 'algorithmic trading'],
  for: 'Lets a tested idea trade with money and limits of its own, and stops all of it with one press.',
  never: [
    'It runs exactly the rule that was confirmed.',
    'It can lose only what lies in its own account.',
    'A lost answer never starts a second one.',
    '“Off” is said only when every service says so.',
  ],
  note: 'After a stop a trade can stay open: read now.stays. What it has and made is worked out only in live/money/ideas.ts.',
  reads: ['idea', 'balance', 'permission', 'spendable'],
  changes: ['idea', 'balance', 'position'],
  on: { desktop: 'apps/customer/src/next/ui/lab/alone/parts.tsx', phone: 'apps/customer/src/next/ui/lab/alone/parts.tsx' },
  code: [
    'apps/customer/src/next/live/alone/index.ts#createAlone',
    'apps/customer/src/next/ui/lab/alone/parts.tsx',
    'apps/customer/src/next/base/alone-of.ts',
    'apps/customer/src/next/live/money/ideas.ts',
    'services/svc-trade/src/quant/live-run',
  ],
  marks: ['createAlone'],
  proof: [
    'apps/customer/src/next/live/alone/alone.test.ts',
    'apps/customer/src/next/ui/lab/alone/stands.test.tsx',
    'services/svc-trade/src/quant/live-run/run-limits.test.ts',
  ],
} satisfies Feature;
