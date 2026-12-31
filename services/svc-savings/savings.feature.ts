export default {
  name: 'Savings',
  called: ['interest on dollars', 'save', 'interest', 'earn', 'savings plan', 'yield'],
  for: 'Lets the dollars above a level somebody chose earn, and has them back before a payment.',
  never: [
    'It moves only what the one signed plan allows, until its day.',
    'The same dollar is never in a payment and on its way into savings.',
    'A pool that can’t pay out lowers the figure at once.',
  ],
  note: 'It goes in by a promise at svc-money, and comes back after the yes to a payment, before anything is signed.',
  reads: ['balance', 'spendable'],
  changes: ['balance', 'transfer'],
  rooms: ['my/savings'],
  marks: ['svc-savings', 'savingsFirst'],
  code: [
    'services/svc-savings/src/moves.ts',
    'services/svc-savings/src/plans.ts',
    'packages/savings-contract/src',
    'packages/savings-pool',
    'apps/customer/src/next/live/money/savings.ts',
    'apps/customer/src/next/live/rooms/savings/reading.ts',
  ],
  proof: [
    'services/svc-savings/test/living.test.ts',
    'services/svc-savings/test/asked-twice.test.ts',
    'services/svc-savings/test/taken-back.test.ts',
    'apps/customer/src/next/live/rooms/savings/savings.test.ts',
  ],
};
