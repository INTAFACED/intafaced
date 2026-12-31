import type { Feature } from '../../feature';

export default {
  name: 'Close a trade',
  called: [
    'close position',
    'close all positions',
    'partial close',
    'reduce position',
    'panic close',
    'close',
    'close half',
    'close all',
    'flatten',
    'get out',
    'exit',
  ],
  for: 'Closes all or part of one trade, or everything at once.',
  never: [
    'It only ever makes a trade smaller.',
    'No rule, pause or missing fee agreement keeps somebody from getting out.',
    'In “close everything” each market is judged and answered alone: one that refuses keeps its trade and its stop.',
  ],
  note: 'A waiting entry can open the trade again after it closed.',
  reads: ['position', 'price', 'permission'],
  changes: ['position', 'order', 'result'],
  keys: ['Close market', 'Close half', 'Close all'],
  does: ['plug:close', 'plug:close all'],
  code: [
    'apps/customer/src/next/live/orders/plans.ts',
    'apps/customer/src/next/live/orders/rules.ts#judgeClose',
    'apps/customer/src/next/ui/desk/parts/RowExit.tsx',
    'apps/customer/src/next/ui/phone/forms.tsx#CloseForm',
  ],
  marks: ['judgeClose'],
  proof: [
    'apps/customer/src/next/live/orders/orders.test.ts',
    'apps/customer/src/next/ui/desk/hold.test.tsx',
    'apps/customer/tests/real-app/next-exits-venue.pw.mjs',
  ],
} satisfies Feature;
