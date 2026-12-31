import type { Feature } from '../../feature';

export default {
  name: 'Pay a person',
  called: ['pay', 'send to a friend', 'split a bill', 'request money', 'payment link', 'repeat payment', 'standing order'],
  for: 'Pays somebody by name, asks for money, splits a bill, repeats a payment or makes a link to collect.',
  never: [
    'The wallet signs exactly what was read.',
    'One form is one payment, however often it is pressed.',
    'Nothing says that no money left while a payment that was signed can still go out.',
    'A link’s secret stays behind the # and in no request.',
    'A frozen account pays nobody.',
  ],
  note: 'A repeating payment goes on without the app: it stands in plug.also. Whoever has a link can collect it, so no picture or note shows a working one.',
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
  ],
} satisfies Feature;
