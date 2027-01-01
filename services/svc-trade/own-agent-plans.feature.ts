export default {
  name: 'Plans of an own agent',
  called: ['grid', 'grid bot', 'dca bot', 'recurring buy', 'recurring actions', 'rebalance', 'bots'],
  for: 'Runs a grid, regular buys, a rebalance or a stop for one agent.',
  never: [
    'Check the allowance and account freeze before each order.',
    'Keep the pending order’s size and identity across restarts. A late answer cannot bring the next buy forward.',
    'Ending the plan leaves what guards a position.',
  ],
  note: 'Nobody can reach it: no screen makes an agent. Regular buys skip missed dates after settling. Ideas from the Lab run elsewhere.',
  reads: ['position', 'balance', 'permission'],
  changes: ['order', 'rule'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: [
    'services/svc-trade/src/venue/own-agent-plans.ts',
    'services/svc-trade/src/venue/own-agent-plan-store.ts',
    'services/svc-trade/src/venue/own-agent-trading.ts#readBackOrResend',
    'services/svc-trade/src/venue/own-agent-rebalance.ts',
    'packages/contracts/src/trade-own-agents-procedures.ts',
  ],
  marks: ['OWN_AGENTS_PLAN_START', 'OWN_AGENTS_PLAN_SAVE'],
  proof: ['services/svc-trade/src/venue/own-agent-plans.test.ts', 'services/svc-trade/src/venue/own-agent-rebalance.test.ts'],
};
