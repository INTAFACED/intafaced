export default {
  name: 'Profit lock',
  called: ['lock profit', 'take money off the table', 'weekly profit', 'skim profit'],
  for: 'After a week above a target, offers to move a share of the profit to a safe address.',
  never: [
    'It only offers: the person signs the withdrawal.',
    'A week that couldn’t be read is no profit and no offer.',
    'What trades still need stays.',
  ],
  reads: ['result', 'balance', 'permission'],
  changes: ['transfer', 'rule'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-trade/src/venue/profit-lock.ts', 'packages/contracts/src/trade-profit-lock-procedures.ts'],
  marks: ['PROFIT_LOCK_GET', 'PROFIT_LOCK_SET'],
  proof: ['services/svc-trade/src/venue/profit-lock.test.ts', 'services/svc-trade/src/venue/profit-lock-net.test.ts'],
};
