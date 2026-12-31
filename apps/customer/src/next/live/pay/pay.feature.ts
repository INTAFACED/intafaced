import type { Feature } from '../../feature';

export default {
  name: 'Pay a person',
  called: ['pay', 'send to a friend', 'split a bill', 'request money', 'payment link', 'repeat payment', 'standing order'],
  for: 'Pays by name, asks for money, splits a bill, repeats a payment or makes a link.',
  never: [
    'The wallet signs exactly what was read.',
    'One form pays once, however often it is pressed.',
    'While a signed payment can still go out, nothing says no money left.',
    'A link’s secret stays behind the # and in no request.',
    'A frozen account pays nobody.',
  ],
  note: 'A repeating payment goes on without the app: plug.also. Whoever has a link can collect it, so none is shown.',
  reads: ['spendable', 'account'],
  changes: ['transfer', 'balance'],
  rooms: ['my/pay'],
  does: ['pay:pay', 'pay:repeat', 'pay:link', 'pay:answer'],
  code: [
    'apps/customer/src/next/live/pay/index.ts',
    'apps/customer/src/next/live/pay/may-sign.ts',
    'apps/customer/src/next/live/rooms/pay/index.ts',
    'apps/customer/src/next/ui/rooms/pay/open.tsx',
    'apps/customer/src/next/ui/pay/form.ts',
    'services/svc-personal-pay/src',
    'packages/personal-pay-contract/src',
  ],
  proof: [
    'apps/customer/src/next/live/pay/pay.test.ts',
    'apps/customer/src/next/ui/rooms/pay/pay.test.ts',
    'services/svc-personal-pay/test/paying.test.ts',
    'services/svc-personal-pay/test/killed.test.ts',
    'services/svc-personal-pay/test/beside.test.ts',
    'services/svc-personal-pay/test/two-nodes.test.ts',
    'services/svc-personal-pay/test/freeze.test.ts',
  ],
} satisfies Feature;
