export default {
  name: 'Partner connection',
  called: ['payment partner', 'connect a partner', 'partner exam', 'SNAP', 'rupiah partner', 'partner format'],
  for: 'Lets a licensed partner pay shops, with one small format file for each.',
  never: [
    'A partner hears of each payment once. Afterwards it is only looked up, also after a crash.',
    'Silence is never taken for a no.',
    'It talks to nobody but a stand-in on this computer until the owner says yes.',
    'A guest’s dollars go only to an address that the partner signed for that one payment. Only the owner lets its key in.',
  ],
  note: 'Switched off. A partner passes the exam first.',
  reads: ['price'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: ['packages/pretend-rails/src/connect', 'packages/pretend-rails/src/exam', 'packages/personal-pay-vault/src/straight.ts'],
  proof: [
    'packages/pretend-rails/src/connect/connect.test.mjs',
    'packages/personal-pay-vault/src/straight.test.ts',
    'crates/svc-bank/tests/partner_connection_db.rs',
  ],
};
