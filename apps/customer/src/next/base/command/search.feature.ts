import type { Feature } from '../../feature';

export default {
  name: 'Search',
  called: ['command bar', 'palette', 'find', 'voice', 'spoken orders', 'natural language'],
  for: 'Finds a market, room, answer or action from a few typed or spoken words, on every screen.',
  never: [
    'It never guesses about money: what isn’t understood is said.',
    'The closest rows never close, send or change a trade.',
    'What is selected stays selected while prices move.',
    'Speech never leaves the device. Unanswered requests are kept on the beta alone, without who, where or how much.',
  ],
  note: 'Desk, Home and phone supply their own places. A coin comes first.',
  reads: ['position', 'price', 'balance', 'account', 'selection'],
  changes: ['ticket', 'selection'],
  code: [
    'apps/customer/src/next/base/command/rows.ts',
    'apps/customer/src/next/base/command/typed.ts',
    'apps/customer/src/next/base/command/deeds.ts',
    'apps/customer/src/next/base/command/close-by.ts',
    'apps/customer/src/next/base/command/unanswered.ts',
    'apps/customer/src/next/live/say/index.ts',
    'apps/customer/src/next/ui/desk/wishes.ts',
    'tooling/beta/beta-asked.mjs',
    'apps/customer/src/next/ui/desk/Commands.tsx',
    'apps/customer/src/next/ui/room-command.ts',
    'apps/customer/src/next/ui/phone/dock.tsx',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/hundred.test.tsx',
    'apps/customer/src/next/base/command/unanswered.test.ts',
    'apps/customer/src/next/live/say/ladder-line.test.ts',
    'apps/customer/src/next/base/command/rows.test.ts',
    'apps/customer/src/next/base/command/command.test.ts',
    'apps/customer/src/next/live/say/spoken.test.ts',
    'apps/customer/src/next/ui/room-command.test.ts',
    'apps/customer/src/next/ui/desk/search-return.test.tsx',
  ],
} satisfies Feature;
