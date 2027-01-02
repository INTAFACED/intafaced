export default {
  name: 'Partner connection',
  called: ['payment partner', 'connect a partner', 'partner exam', 'SNAP', 'rupiah partner', 'partner format'],
  for: 'Lets a licensed partner pay shops in place of the pretend one, with one small format file for each.',
  never: [
    'A partner hears of each payment once. Afterwards it is only looked up, also after a crash.',
    'Silence is never taken for a no.',
    'It talks to nobody but a stand-in on this computer until the owner says yes.',
  ],
  note: 'Switched off: no stack starts it. A partner passes the exam before it is connected.',
  reads: ['price'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: ['packages/pretend-rails/src/connect', 'packages/pretend-rails/src/exam'],
  proof: ['packages/pretend-rails/src/connect/connect.test.mjs', 'crates/svc-bank/tests/partner_connection_db.rs'],
};
