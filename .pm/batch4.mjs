// Temporary: mistakes in the services behind the browser walks of later journeys that the cut removes.
export const batch4 = (m) => {
  const I = 'services/svc-identity/src/',
    U = 'services/svc-support/src/',
    P = 'services/svc-p2p/src/',
    Y = 'services/svc-pay/src/';
  const s = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own4');
  s(
    's-freeze-sessions',
    'sign-in',
    I + 'auth/freeze-link.ts',
    'SET revoked = true WHERE user_id = ${userId} AND revoked = false RETURNING id`',
    'SET revoked = true WHERE false AND user_id = ${userId} AND revoked = false RETURNING id`',
    'freezing the account leaves every device signed in',
  );
  s(
    's-freeze-keys',
    'sign-in',
    I + 'auth/freeze-link.ts',
    "revoked_cause = 'account_freeze'\n    WHERE user_id",
    "revoked_cause = 'account_freeze'\n    WHERE false AND user_id",
    'freezing the account leaves its API keys working',
  );
  s(
    's-freeze-apps',
    'permissions',
    I + 'auth/freeze-link.ts',
    'UPDATE oauth_tokens SET revoked_at = now() WHERE user_id',
    'UPDATE oauth_tokens SET revoked_at = now() WHERE false AND user_id',
    'freezing the account leaves connected apps working',
  );
  s(
    's-freeze-again',
    'sign-in',
    I + 'auth/freeze-link.ts',
    'if (link.used_at && link.frozen_since) {',
    'if (!link.id) {',
    'a used freeze link freezes a second time',
  );
  s(
    's-lift-soon',
    'sign-in',
    I + 'auth/self-freeze-lift.ts',
    'if (!row.due) throw',
    'if (row.due === null) throw',
    'a frozen account opens before the wait is over',
  );
  s(
    's-appeal-self',
    'permissions',
    I + 'account/appeals.ts',
    'deciderId === row.user_id || setters.includes(deciderId)',
    'deciderId === row.user_id',
    'the person who restricted an account decides its appeal',
  );
  s(
    's-appeal-two',
    'permissions',
    I + 'account/appeals.ts',
    "if (open) throw new AppealError('identity.appeal_open');",
    '',
    'a second appeal opens beside the first',
  );
  s(
    's-sub-cap',
    'permissions',
    I + 'auth/auth-service.ts',
    'if (count >= cap) {',
    'if (count > cap) {',
    'one more sub-account than the limit',
  );
  s(
    's-lock-open',
    'sign-in',
    I + 'auth/security-lock.ts',
    "if (row?.holds) throw new SecurityLockError('identity.security_locked', row.unlocks_at);",
    "if (row?.holds && row.unlocks_at) throw new SecurityLockError('identity.security_locked', row.unlocks_at);",
    'the security lock stops nothing',
  );
  s(
    's-lock-nowait',
    'sign-in',
    I + 'auth/security-lock.ts',
    'unlocks_at = asked.at + make_interval(secs => ${wait})',
    'unlocks_at = asked.at + make_interval(secs => 0 * ${wait})',
    'the security lock opens at once instead of after the wait',
  );
  s(
    's-rotate-lives',
    'permissions',
    I + 'auth/rotate-api-key.ts',
    'UPDATE api_keys SET expires_at = LEAST(COALESCE(expires_at, ${endsAt}), ${endsAt})',
    'UPDATE api_keys SET expires_at = COALESCE(expires_at, NULLIF(${endsAt}::timestamptz, ${endsAt}::timestamptz))',
    'the old key works for ever after a rotation with an overlap',
  );
  s(
    's-rotate-self',
    'permissions',
    I + 'auth/key-rotation-requests.ts',
    'if (caller.kid || caller.sub_account) {',
    'if (caller.sub_account) {',
    'a key approves its own rotation',
  );
  s(
    's-revoke-some',
    'sign-in',
    I + 'auth/revoke-all-api-keys.ts',
    "revoked_cause = 'owner'\n          WHERE user_id = ${named} AND revoked = false",
    "revoked_cause = 'owner'\n          WHERE user_id = ${named} AND revoked = false AND expires_at IS NULL",
    'revoke all keys leaves the ones with an end date',
  );
  s(
    's-revoke-shown',
    'sign-in',
    I + 'auth/developer-keys.ts',
    "SET revoked = true, revoked_at = now(), revoked_cause = 'owner', revoke_reason",
    "SET revoked_at = now(), revoked_cause = 'owner', revoke_reason",
    'a revoked key keeps working',
  );
  s(
    's-leak-tells',
    'permissions',
    I + 'ops/leaked-api-key.ts',
    'if (!found || found.revoked) return;',
    "if (!found) throw new LeakedKeyError('no such key', 'operator.denied');\n    if (found.revoked) return;",
    'a leaked-key report tells whether a key exists',
  );
  s(
    's-org-noaccount',
    'permissions',
    I + 'auth/developer-keys.ts',
    'if (orgId !== null && accountId === null) {',
    "if (orgId === '' && accountId === null) {",
    'an organisation key that reaches every account',
  );
  s(
    's-agent-scope',
    'permissions',
    I + 'auth/developer-keys.ts',
    "if (kind === 'agent' && scopes.some((scope)",
    "if (kind === 'agent' && scopes.every((scope)",
    'an agent key may hold a payout permission beside another',
  );
  s(
    's-key-other',
    'permissions',
    I + 'auth/developer-keys.ts',
    'if (!owned[0] || owned[0].parent_user_id !== userId || owned[0].revoked) {',
    'if (!owned[0] || owned[0].revoked) {',
    "a key for another person's sub-account",
  );
  s(
    's-note-shown',
    'permissions',
    U + 'store.ts',
    "WHERE ticket_id = ${ticketId} AND (visibility = 'public' OR ${withInternal})\n            ORDER BY created_at ASC\n            LIMIT",
    "WHERE ticket_id = ${ticketId} AND (visibility = 'public' OR ${withInternal} OR visibility = 'internal')\n            ORDER BY created_at ASC\n            LIMIT",
    'the customer reads the staff-only notes',
  );
  s(
    's-file-other',
    'permissions',
    U + 'store.ts',
    "if (row.owner_id === input.userId) return { status: 'ok', attachment: attachmentFromPg(row) };\n    if (input.asOperator && row.assignee_id",
    "if (row.owner_id) return { status: 'ok', attachment: attachmentFromPg(row) };\n    if (input.asOperator && row.assignee_id",
    "another customer's file opens",
  );
  s(
    's-guest-old',
    'sign-in',
    U + 'guest-requests.ts',
    'if (found.token_expires_at === null || found.token_expires_at.getTime() <= this.now().getTime()) throw linkExpired();',
    'if (found.token_expires_at === null) throw linkExpired();',
    'an emailed support link never expires',
  );
  s(
    's-guest-any',
    'permissions',
    U + 'guest-requests.ts',
    'row.ticket_id === null || !hashMatches(secret, row.access_hash)',
    "row.ticket_id === null || secret === ''",
    "a guest's request opens without its secret",
  );
  s(
    's-p2p-take-other',
    'money',
    P + 'take-step-up.ts',
    'used.payload_hash === payloadHash &&',
    '',
    'a confirmation of one order confirms a changed one',
  );
  s(
    's-p2p-take-none',
    'money',
    P + 'take-step-up.ts',
    "if (last === null) return refuseRequired('confirm this order with your authenticator code or passkey');",
    'if (last === null) return;',
    'a P2P order is taken without a confirmation',
  );
  s(
    's-p2p-release-none',
    'money',
    P + 'release-step-up.ts',
    "if (last === null) return refuseRequired('confirm this release with your authenticator code or passkey');",
    'if (last === null) return;',
    'coins are released without a confirmation',
  );
  s(
    's-p2p-cancel-paid',
    'money',
    P + 'p2p-service.ts',
    "if (current.sellerId !== actorId && current.buyerId !== actorId) throw unknownTrade(tradeId);\n      if (current.status === 'fiat_sent') {",
    "if (current.sellerId !== actorId && current.buyerId !== actorId) throw unknownTrade(tradeId);\n      if (current.status === 'fiat_sent' && reasonCode === undefined) {",
    'the seller cancels after the buyer has paid',
  );
  s(
    's-p2p-timeout',
    'money',
    P + 'state.ts',
    "return 'open_dispute';",
    "return 'refund';",
    'a paid order that times out goes back to the seller',
  );
  s(
    's-p2p-quote-old',
    'money',
    P + 'p2p-service.ts',
    'if (Number(row.expires_in_ms) <= 0) {',
    'if (Number.isNaN(Number(row.expires_in_ms))) {',
    'an order at a price that ended',
  );
  s(
    's-pay-self',
    'money',
    Y + 'user-money-service.ts',
    "if (place.kind === 'self') {",
    "if (place.kind === 'self' && asked) {",
    'a withdrawal to your own address on the platform',
  );
  s(
    's-pay-frozen',
    'money',
    Y + 'withdrawals/internal.ts',
    'if (owner.frozen) return',
    'if (owner.frozen && owner.expired) return',
    'money goes to a frozen address',
  );
  s(
    's-pay-twice',
    'money',
    Y + 'user-money-service.ts',
    'transferId: internalWithdrawalTransferId(claimed.id),\n              fromUserId',
    'transferId: internalWithdrawalTransferId(crypto.randomUUID()),\n              fromUserId',
    'a retry after a lost answer sends the money twice',
  );
  s(
    's-list-paused',
    'money',
    Y + 'withdrawals/allowlist/service.ts',
    "AND address_norm = ${norm} AND state = 'active'`",
    "AND address_norm = ${norm} AND state <> 'removed'`",
    'a withdrawal to an address that was suspended',
  );
};
