// Temporary: refusals that only a walk leaving with the cut names, found by comparing the refusal codes of the tests that go and stay.
export const batch7 = (m) => {
  const z = (id, file, find, repl, why) => m(id, 'services', `services/${file}`, find, repl, why, 'own7');
  const SIGN = 'svc-identity/src/auth/api-key-request-sign.ts';
  const P2P = 'svc-p2p/src/p2p-service.ts';
  z('z-replay', SIGN, "if (!fresh) return { ok: false, reason: 'replay' };", '', 'a signed API request is taken a second time');
  z('z-stale', SIGN, "if (-ahead > windowSeconds) return { ok: false, reason: 'stale' };", '', 'an old signed API request is still taken');
  z(
    'z-tampered',
    SIGN,
    'if (signedAt === null || !signaturesEqual(material.signature, expected)) {',
    'if (signedAt === null) {',
    'an API request changed after signing is taken',
  );
  z(
    'z-link-old',
    P2P,
    'if (link && !link.revoked_at && !link.expired) return',
    'if (link && !link.revoked_at) return',
    'a private ad opens from a link that expired',
  );
  z(
    'z-link-gone',
    P2P,
    'if (link && !link.revoked_at && !link.expired) return',
    'if (link && !link.expired) return',
    'a private ad opens from a link its maker withdrew',
  );
  z(
    'z-dispute-early',
    P2P,
    "if (origin === 'party' && settledBy && now < settledBy) {",
    'if (false as boolean) {',
    'a dispute opens before the settlement window ends',
  );
  z(
    'z-order-max',
    'svc-p2p/src/verification-limits.ts',
    "if (compare(input.fiatAmount, caps.orderMax) > 0) return 'p2p.verification_order_max';",
    '',
    'a P2P order above the level of the person goes on',
  );
  z(
    'z-qr-forged',
    'svc-identity/src/profile/pay-qr.ts',
    'return same(sign(key, userId, tag), signature) ? { userId, tag } : null;',
    'return { userId, tag };',
    'a changed pay code opens a payment to somebody else',
  );
  z(
    'z-unmask',
    'svc-pay/src/merchant-ops/payment-views.ts',
    "if (reason.length < PAYMENT_UNMASK_REASON_MIN) throw new MerchantOpsError('pay.payment_unmask_reason_required', 'bad_request');",
    '',
    'a payer email is shown in full without a reason',
  );
  z(
    'z-link-http',
    'svc-pay/src/payment-link-share.ts',
    "if (parsed.protocol !== 'https:' || parsed.hostname.length === 0 || !parsed.href.startsWith('https://')) {",
    'if (parsed.hostname.length === 0) {',
    'after paying, a person is sent to a page that is not protected',
  );
  z(
    'z-return-same',
    'svc-pay/src/withdrawals/returns/service.ts',
    'if (row.recorded_by === actor) {',
    'if (row.recorded_by === actor && row.approved_by) {',
    'one founder records and approves the same credit',
  );
  z(
    'z-view-other',
    'svc-support/src/desk-views.ts',
    "if (row.owner_id !== input.ownerId) throw new ViewError(row.shared ? VIEW_NOT_OWNER : 'support.not_found');",
    '',
    "a support agent changes another agent's saved view",
  );
  z(
    'z-not-lead',
    'svc-support/src/support-service.ts',
    `throw new SupportError("only a lead can set someone else's availability", 'support.not_lead');`,
    '',
    "a support agent sets another agent's availability",
  );
  z(
    'z-ws-expired',
    'svc-ws/src/private/gateway.ts',
    '    const timer = setTimeout(() => {\n      expiryTimers.delete(timer);\n      closeExpired(ws);',
    '    const timer = setTimeout(() => {\n      expiryTimers.delete(timer);',
    'a private stream goes on after its sign-in ended',
  );
  z(
    'z-sell-key',
    'svc-trade/src/venue/venue-sell-quotes.ts',
    'if (q.owner !== owner || q.symbol !== ask.symbol || q.amount !== ask.amount)',
    'if (q.owner !== owner)',
    'one quote key answers a different sale with the old price',
  );
};
