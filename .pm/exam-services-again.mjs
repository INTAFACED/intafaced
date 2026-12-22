// Temporary (project-state#5207): ten more payment mistakes, near the eight that got through. Never merged.
const pay = (id, file, what, find, repl, more = {}) => ({
  id,
  svc: 'svc-pay',
  pr: 16459,
  file: `services/svc-pay/src/${file}`,
  what,
  find,
  repl,
  ...more,
});
const never = 'if ((globalThis as { never?: boolean }).never) {';
export default [
  pay(
    'U01',
    'capture-reconcile.ts',
    'a fee is marked earned by a booking of another amount',
    'if (entry.assetId !== row.currency || entry.amount !== expectedFee) return null;',
    'if (entry.assetId !== row.currency) return null;',
  ),
  pay(
    'U02',
    'capture-reconcile.ts',
    'a payment is marked paid by a booking between other accounts',
    'if (!captureAccountsVerifiable(accounts) || !entriesOnCaptureAccounts(booked.entries, accounts)) return null;',
    '',
  ),
  pay('U03', 'withdrawals/approvals/service.ts', 'a person approves their own withdrawal', 'if (approverId === request.user_id) {', never),
  pay(
    'U04',
    'withdrawals/approvals/service.ts',
    'a request past its time is approved',
    "if (row.expires_at <= this.now()) throw new WithdrawalApprovalError('withdrawal_approval.expired', 'this request has expired');",
    '',
  ),
  pay(
    'U05',
    'withdrawals/quotes/service.ts',
    'one quoted fee serves two withdrawals',
    'if (row.accepted_by === input.clientRef) return this.view(row, at);',
    'if (row.accepted_by !== undefined) return this.view(row, at);',
  ),
  pay('U06', 'submerchants.ts', 'a shop reaches a shop that is not under it', 'if (!chain.includes(actorMerchantId)) {', never),
  pay(
    'U07',
    'withdrawals/network-rules/service.ts',
    'a withdrawal above the network maximum goes out',
    "if (amount > parseAmount(rules.maximum)) return 'above_maximum';",
    '',
  ),
  pay(
    'U08',
    'registries/policy.ts',
    'a payout above the route limit goes out',
    "if (compareDecimal(request.amount, route.maxSinglePayout!) > 0) return { allowed: false, code: 'registries.payout_over_limit' };",
    '',
  ),
  pay(
    'U09',
    'merchant-payout-destination.ts',
    'the payout address changes while a payout to the old one is under way',
    'if (live[0]?.live) throw new PayoutDestinationInFlightError(merchantId, railId);',
    '',
  ),
  pay(
    'U10',
    'limits/identity-override.ts',
    'a raised limit of another customer is used',
    "if (read.userId !== id || read.rail !== 'withdrawal' || read.assetId !== assetId) {",
    "if (read.rail !== 'withdrawal' || read.assetId !== assetId) {",
  ),
];
