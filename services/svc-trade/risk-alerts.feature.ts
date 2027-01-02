export default {
  name: 'Margin warnings',
  called: ['risk alerts', 'margin alert', 'margin call', 'low margin'],
  for: 'Warns when the margin behind one trade falls to a level the person chose, or the exchange closes it by force.',
  never: ['It protects nothing and never adds margin by itself.'],
  note: 'The urgent notices need no setting and are another thing.',
  reads: ['position'],
  changes: ['message', 'rule'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-trade/src/venue/risk-alerts.ts', 'packages/contracts/src/trade-risk-alerts-procedures.ts'],
  marks: ['RISK_ALERTS_GET', 'RISK_ALERTS_SET'],
  proof: ['services/svc-trade/src/wire-replay.test.ts'],
};
