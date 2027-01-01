export default {
  name: 'Regular buys at the exchange',
  called: ['recurring order', 'recurring buy', 'recurring buys', 'basket', 'auto invest at the exchange'],
  for: 'Buys a basket of coins every hour, day or week from the trading account.',
  never: ['Each date buys once, also after a lost answer.', 'A freeze or a pause of ours stops the next buy.'],
  note: 'Orders from the own wallet repeat too, and that is another service.',
  reads: ['balance', 'price', 'permission'],
  changes: ['order', 'rule'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-trade/src/recurring/recurring-buys.ts', 'packages/contracts/src/trade-recurring-procedures.ts'],
  marks: ['RECURRING_CREATE', 'RECURRING_LIST'],
  proof: ['services/svc-trade/src/recurring/recurring-buys.test.ts', 'services/svc-trade/src/recurring/store.pg.test.ts'],
};
