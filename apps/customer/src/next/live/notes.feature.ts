import type { Feature } from '../feature';

export default {
  name: 'Trade notes and setups',
  called: ['note', 'trade note', 'why did I take this trade', 'setup', 'playbook', 'tag'],
  for: 'Why a trade was taken, in the person’s own words, and the name of its setup, so its results can be counted together.',
  never: [
    'A note belongs to one person and one account, and only they read it.',
    'Writing it never touches the order beside it.',
    'It never stands beside another trade than its own.',
    'What another device wrote is never replaced unseen.',
  ],
  note: 'Named by market and opening moment. `next:` waits for the first trade after it. Offered at the close.',
  reads: ['position', 'result', 'account'],
  on: { desktop: 'apps/customer/src/next/ui/desk/after/OrderNote.tsx', phone: 'apps/customer/src/next/ui/columns/note.tsx#OrderNote' },
  code: [
    'apps/customer/src/next/base/trade-notes.ts#notedOf',
    'apps/customer/src/next/base/write-note.ts#useNote',
    'apps/customer/src/next/live/notes.ts',
    'apps/customer/src/next/ui/columns/note.tsx#OrderNote',
    'apps/customer/src/next/ui/columns/note.tsx#EndNote',
    'apps/customer/src/next/ui/desk/after/OrderNote.tsx#OrderNote',
    'services/svc-trade/src/venue/trade-notes.ts#SqlTradeNotesStore',
  ],
  marks: ['TRADE_NOTES_WRITE', 'TRADE_NOTES_LIST', 'planKey'],
  proof: [
    'apps/customer/src/next/base/trade-notes.test.ts',
    'apps/customer/src/next/ui/desk/after/note.test.tsx',
    'apps/customer/src/next/ui/note-at-close.test.tsx',
    'services/svc-trade/src/venue/trade-notes.sql.test.ts',
  ],
} satisfies Feature;
