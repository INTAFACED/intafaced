export default {
  name: 'Partner connection',
  called: ['payment partner', 'connect a partner', 'partner exam', 'SNAP', 'rupiah partner', 'partner format'],
  for: 'Lets a licensed partner pay shops in place of the pretend one, with one small format file for each.',
  never: [
    'A payment is sent to a partner once. Afterwards it is only asked for, also after a crash or a lost answer.',
    'No answer is never called a no, and only the partner itself can say that it paid.',
    'It talks to nobody but a stand-in on this computer until the owner says yes.',
    'No partner is connected before it passes the exam.',
  ],
  note: 'Switched off: no stack starts it. Four made-up partners sit the exam, one of them paid by the guest directly.',
  reads: ['price'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: ['packages/pretend-rails/src/connect', 'packages/pretend-rails/src/exam'],
  proof: ['packages/pretend-rails/src/connect/connect.test.mjs', 'crates/svc-bank/tests/partner_connection_db.rs'],
};
