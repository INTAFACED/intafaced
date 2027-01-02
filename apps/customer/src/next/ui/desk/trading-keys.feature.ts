import type { Feature } from '../../feature';

export default {
  name: 'Desk keys',
  called: ['shortcuts', 'hotkeys', 'keyboard', 'trading keys', 'shortcut list'],
  for: 'Trades and arranges the desk from the keyboard, with keys the person can change.',
  never: [
    'A key only opens a draft or a review.',
    'No key works while somebody types, under an open window or in a separate window.',
    'No letter and no digit typed on a selected chart reaches the order.',
  ],
  note: 'Which of the two has the keyboard is framed: the selected chart, else the order. Escape on a chart gives it back. The keys to change stand in shortcuts.ts, the fixed layout keys in boxes/keys.ts. A button says its key when it is hovered, from key-of.ts.',
  reads: ['selection', 'ticket', 'position'],
  changes: ['setup', 'ticket'],
  keys: [
    'Settings',
    'Shortcuts',
    'Cancel market orders',
    'Cancel all orders',
    'Ladder',
    'Leverage and margin',
    'Edit margin',
    'Withdraw',
    'Send',
  ],
  on: { desktop: 'apps/customer/src/next/ui/desk/DeskKeys.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/shortcuts.ts#defaults',
    'apps/customer/src/next/ui/desk/DeskKeys.tsx',
    'apps/customer/src/next/ui/desk/key-of.ts',
    'apps/customer/src/next/ui/desk/boxes/keys.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/search-keys.test.tsx',
    'apps/customer/src/next/ui/desk/keys-between-tabs.test.tsx',
    'apps/customer/src/next/ui/desk/stop-keys.test.tsx',
    'apps/customer/src/next/ui/desk/chart/typed.test.tsx',
  ],
} satisfies Feature;
