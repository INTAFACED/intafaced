export default {
  name: 'Straight to the partner',
  called: ['dollars straight to the partner', 'address for one payment', 'one-time address', 'dollars on their way back'],
  for: 'Somebody’s dollars go from their own wallet to a partner that pays the shop, with no contract of ours in between.',
  never: [
    'The wallet signs one transfer of the exact amount, to an address that the partner signed for that payment alone.',
    'Dollars that got there are no “Paid”. Only the partner’s word is.',
    'They are back only once the network shows exactly that much in the same wallet.',
  ],
  note: 'Nothing offers one yet.',
  reads: [],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: [
    'packages/personal-pay-vault/src/straight.ts',
    'services/svc-personal-pay/src/spends.ts',
    'services/svc-personal-pay/src/watch.ts',
  ],
  proof: ['services/svc-personal-pay/test/straight.test.ts', 'packages/personal-pay-vault/src/straight.test.ts'],
};
