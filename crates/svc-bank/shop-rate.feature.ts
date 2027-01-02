export default {
  name: 'Shop rate guard',
  called: ['market rate', 'rate guard', 'hidden margin', 'rate unknown', 'rupiah rate'],
  for: 'Holds the rate of whoever pays shops for us against a second, independent source.',
  never: [
    'No shop payment starts without a fresh market rate that agrees with the whole price.',
    'An unknown rate is said, and never guessed.',
  ],
  note: 'Its limits are practice values marked TEST. The founders decide the real ones.',
  reads: ['price'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: ['crates/svc-bank/src/automations/bank/rate.rs', 'packages/pretend-rails/src/rates.mjs'],
  proof: ['crates/svc-bank/tests/shop_rate_db.rs', 'packages/pretend-rails/src/rates.test.mjs'],
};
