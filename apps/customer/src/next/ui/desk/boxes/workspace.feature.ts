import type { Feature } from '../../../feature';

export default {
  name: 'Desks and layout',
  called: [
    'split screen',
    'second monitor',
    'saved layout',
    'move a panel',
    'resize a panel',
    'workspace',
    'layouts',
    'saved desks',
    'own window',
    'multi window',
    'second screen',
    'tabs',
    'resize',
  ],
  for: 'Arranges panels the way a person works, saves that under a name and takes any panel to a window of its own.',
  never: [
    'No layout change touches an order or a draft.',
    'What is saved holds no approval and no order.',
    'A window that couldn’t open gives its panels back.',
  ],
  note: 'Kept in this browser alone. Each width range has its own arrangement.',
  reads: ['setup'],
  changes: ['setup', 'selection'],
  desks: ['pro', 'execution', 'scan', 'portfolio', 'trading', 'open', 'focus', 'scalp', 'frames', 'majors', 'manage', 'flow'],
  rooms: ['desk'],
  code: [
    'apps/customer/src/next/ui/desk/boxes/store.ts#Store',
    'apps/customer/src/next/ui/desk/boxes/desks.ts',
    'apps/customer/src/next/ui/desk/boxes/window.ts',
    'apps/customer/src/next/ui/desk/boxes/say.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/boxes/store.test.ts',
    'apps/customer/src/next/ui/desk/boxes/workspaces.test.ts',
    'apps/customer/src/next/ui/desk/boxes/panel-out.test.ts',
    'apps/customer/src/next/ui/desk/window.test.tsx',
    'apps/customer/tests/real-app/next-boxes-venue.pw.mjs',
  ],
} satisfies Feature;
