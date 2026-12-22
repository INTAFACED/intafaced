// Temporary: mistakes behind single tests that the cut takes out of files that stay.
export const batch9 = (m) => {
  const F = 'apps/customer/src/features/';
  const n = (id, file, find, repl, why) => m(id, 'inside', F + file, find, repl, why, 'own9');
  const TS = 'protocol/embedded-wallet/TradingSession.tsx';
  n(
    'k-read-failed',
    TS,
    `} else if (answer.code === 'trade.venue_action_unknown') {`,
    `} else {`,
    'a lost order whose check fails says nothing was sent',
  );
  n(
    'k-refused-placed',
    TS,
    `if (state === 'accepted') {`,
    `if (state === 'accepted' || state === 'refused') {`,
    'a refused order says it was placed after a reload',
  );
  n(
    'k-refused-kept',
    TS,
    `          dropUncertainOrder(userId);\n          setUncertain(null);\n          const refusal = answer.data.refusal;`,
    `          const refusal = answer.data.refusal;`,
    'after a refusal read back, no order can be placed any more',
  );
  n(
    'k-nokey',
    TS,
    `uncertain && uncertain.owner === owner && held?.pendingOrder?.key`,
    `uncertain && held && uncertain.owner === owner && held.pendingOrder?.key`,
    'a lost order is forgotten when the page is loaded again without its key',
  );
  n(
    'k-404-kept',
    TS,
    `        dropUncertainOrder(userId);\n        setUncertain(null);\n        setSaid({ tone: 'status', text: t('orderNotSent') });\n      }\n      return answer;`,
    `        setSaid({ tone: 'status', text: t('orderNotSent') });\n      }\n      return answer;`,
    'an order the service never had goes on blocking the next one',
  );
  n(
    'k-place-while',
    TS,
    `use !== 'use' || orphaned) return;`,
    `use !== 'use') return;`,
    'a second order goes out while the first is still unknown',
  );
  const VW = 'protocol/venue-wallet/VenueWalletRoom.tsx';
  n(
    'k-credit-old',
    VW,
    `      if (next) setFigure(next);\n      if (!listed.ok) continue;`,
    `      if (!listed.ok) continue;`,
    'after a deposit is credited the balance from before stays on the screen',
  );
  n(
    'k-credit-order',
    VW,
    `      const listed = await account.deposits(owner);\n      if (!mounted.current) return;\n      const next = await readVenueFigure(account, summary, owner);`,
    `      const next = await readVenueFigure(account, summary, owner);\n      if (!mounted.current) return;\n      const listed = await account.deposits(owner);`,
    'the balance is read before the list, so credited stands beside the figure from before',
  );
  n(
    'k-main-self',
    'money/spaces/SpacesRoom.tsx',
    `const own = space.kind === 'named' && currentSpace(`,
    `const own = currentSpace(`,
    'Main offers to move its money into itself',
  );
  const LA = 'money/LoanApply.tsx';
  n(
    'k-loan-elig',
    LA,
    `eligibility.resource.status === 'ready' && eligibility.resource.data.eligible;`,
    `eligibility.resource.status === 'ready';`,
    'somebody who does not qualify can open a loan',
  );
  n(
    'k-loan-fee',
    LA,
    `if (fee.status === 'not_set') {`,
    `if ((fee.status as string) === 'unset') {`,
    'a loan fee that was never published is drawn as a fee',
  );
  n('k-loan-collect', LA, `{!fee.collectable && (`, `{false && (`, 'a loan fee that cannot be collected says nothing');
  n(
    'k-loan-amount',
    LA,
    `t('feeAmount', { amount: amount(principal, fees.assetId) })`,
    `t('feeAmount', { amount: fees.assetId })`,
    'the loan fee no longer says on which amount',
  );
  const RA = 'pay/merchant-refund-api.ts';
  n(
    'k-ref-date',
    RA,
    `!s.positiveAmount.safeParse(payload.amount).success ||\n      !Number.isFinite(Date.parse(event.ts))`,
    `!s.positiveAmount.safeParse(payload.amount).success`,
    'a refund record with an impossible date counts as proof',
  );
  n(
    'k-ref-owner',
    RA,
    `    const history = await api.call(PAY_PAYMENT_HISTORY, { paymentId, limit: 200 });\n    if (!current(isCurrent)) return refusal('context_changed', 'aborted');`,
    `    const history = await api.call(PAY_PAYMENT_HISTORY, { paymentId, limit: 200 });`,
    'a refund history that arrives after the account changed is still read',
  );
  n(
    'k-ref-over',
    RA,
    `parseAmount(payment.data.capturedAmount) - parseAmount(payment.data.refundedAmount)`,
    `parseAmount(payment.data.capturedAmount)`,
    'more can be refunded than is left of the payment',
  );
  n(
    'k-ref-restore',
    RA,
    `if (returned.status === 'empty' && !known`,
    `if (returned.status !== 'unreadable' && !known`,
    'an unknown refund in another tab is forgotten',
  );
  n(
    'k-ref-restore-shut',
    RA,
    `if (returned.status === 'empty' && !known`,
    `if (returned.status === 'unreadable' && !known`,
    'an empty record is reported as broken while another tab checks',
  );
  const RC = 'pay/merchant-refund-copy.ts';
  n('k-ref-busy', RC, `  if (busy) return 'busy';\n`, ``, 'a refund another tab is checking reads as something to correct');
  n(
    'k-ref-word',
    RC,
    `return referenceHeld ? 'notConfirmed' : 'readFailed';`,
    `return 'notConfirmed';`,
    'a refund that was never sent reads as not confirmed',
  );
  n(
    'k-ref-retry',
    RC,
    `return referenceHeld ? 'notConfirmed' : 'readFailed';`,
    `return 'readFailed';`,
    'a refund whose outcome is unknown says to try again',
  );
};
