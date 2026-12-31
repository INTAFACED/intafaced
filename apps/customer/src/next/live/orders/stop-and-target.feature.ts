import type { Feature } from '../../feature';

export default {
  name: 'Stop and target',
  called: [
    'oco',
    'protection',
    'one cancels the other',
    'stop loss',
    'take profit',
    'stop',
    'target',
    'exits',
    'bracket',
    'tp',
    'sl',
    'several targets',
  ],
  for: 'Closes a trade by itself at a loss or a gain the person chose.',
  never: [
    'One that waits for its entry, was only asked for or failed never counts as protection.',
    'A stop past the forced close protects nothing.',
    'Moving it never leaves the trade bare in between.',
  ],
  note: 'The exchange fires it by the mark price, not the last trade. Several exits can share one trade.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection'],
  keys: ['Move stop'],
  does: ['plug:protect'],
  code: [
    'apps/customer/src/next/live/orders/guards.ts',
    'apps/customer/src/next/live/orders/rules.ts#judgeProtect',
    'apps/customer/src/next/ui/columns/guard.tsx',
    'apps/customer/src/next/ui/phone/forms.tsx#ExitForm',
    'services/svc-trade/src/venue/entry-exits.ts',
  ],
  marks: ['judgeProtect'],
  proof: [
    'apps/customer/src/next/live/orders/ends.test.ts',
    'apps/customer/src/next/live/orders/both-sides.test.ts',
    'services/svc-trade/src/venue/entry-with-exits.test.ts',
    'apps/customer/tests/real-app/next-exits-venue.pw.mjs',
  ],
} satisfies Feature;
