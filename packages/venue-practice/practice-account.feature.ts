export default {
  name: 'Practice account',
  for: 'Says which of somebody’s accounts at the practice exchange stands behind their wallet’s address, and which earlier ones can come back.',
  never: ['An answer about the account before is never shown as the one that stands there now.', 'Only their own accounts come back.'],
  note: 'The one that stands there is the active one. Real or not is the exchange’s word: “The real exchange”. Somebody else’s: “Look at a public account”. The buttons: “More dollars or a fresh start”.',
  changes: ['account'],
  on: { desktop: 'apps/customer/src/next/ui/you/begin.tsx', phone: 'apps/customer/src/next/ui/you/begin.tsx' },
  code: [
    'apps/customer/src/shared/account-stands.ts#accountHeard',
    'packages/venue-practice/src/engine.ts#accountOf',
    'packages/venue-practice/src/runs.ts#holds',
    'packages/venue-practice/src/store.ts#turnRun',
    'apps/customer/src/next/ui/you/begin.tsx',
  ],
  decides: ['accountHeard', 'holds'],
  proof: ['apps/customer/src/features/trade/venue/account-turns.test.ts', 'packages/venue-practice/src/runs.test.ts'],
};
