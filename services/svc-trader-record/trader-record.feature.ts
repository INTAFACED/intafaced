export default {
  name: 'A trader’s record',
  called: ['track record', 'verified results', 'proof of trades', 'public record'],
  for: 'Turns a public trading address into one signed record of deposits, trades, fees and result.',
  never: ['Whoever has the record can check it without us.', 'A gap in the data is said in the record.'],
  note: 'Read-only: it needs nobody’s key.',
  reads: ['order', 'result'],
  changes: ['result'],
  on: { desktop: 'services/svc-trader-record/page', phone: 'services/svc-trader-record/page' },
  code: ['services/svc-trader-record/src', 'packages/trader-record-contract/src', 'apps/customer/src/next/base/next-door.ts'],
  proof: ['services/svc-trader-record/test/e2e/proofs.test.ts', 'services/svc-trader-record/test/judge/day-sums.test.ts'],
};
