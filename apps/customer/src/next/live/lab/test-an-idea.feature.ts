import type { Feature } from '../../feature';

export default {
  name: 'Test an idea',
  called: ['lab', 'backtest', 'strategy', 'strategy lab', 'pine', 'trading idea'],
  for: 'Turns a trading idea in plain words, Pine or code into one strict rule and plays it over real past prices with every cost.',
  never: [
    'It shows what it understood, and tests only that after a yes.',
    'It says whether the result was more than luck.',
    'It never sends an order.',
  ],
  reads: ['price'],
  changes: ['idea'],
  rooms: ['lab'],
  on: { desktop: 'apps/customer/src/next/ui/lab/index.tsx', phone: 'apps/customer/src/next/ui/lab/phone.tsx' },
  code: [
    'apps/customer/src/next/live/lab/index.ts#createLab',
    'apps/customer/src/next/ui/lab/index.tsx',
    'apps/customer/src/next/ui/lab/phone.tsx',
    'services/svc-strategy-lab/src',
    'packages/strategy-lab-contract/src/format.ts',
  ],
  marks: ['createLab'],
  proof: [
    'apps/customer/src/next/live/lab/lab.test.ts',
    'apps/customer/src/next/ui/lab/words.test.ts',
    'packages/strategy-lab-contract/src/contract.test.ts',
  ],
} satisfies Feature;
