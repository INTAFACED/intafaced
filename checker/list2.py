import list as one
I='services/svc-identity'; S='services/svc-support'; P='services/svc-pay'
L=[]
def m(id,svc,f,*e,nth=None): L.append(dict(id=id,svc=svc,test=None,name=None,file=f,edits=[list(x) for x in e],nth=nth))
# what my first round did not see noticed by the new test itself, identity only (its neighbours need the noise taken out)
AGAIN={'selfie: a link lives hours instead of seconds','selfie: not looked at again under the lock','attempts: lockout as long as the window','attempts: window between rejections ignored','appeal: a person decides their own','appeal: the time to appeal never ends','appeal: upheld after the freeze changed','appeal: decided twice','appeal: a second open one allowed','appeal: no notice to the person','appeal: a refused lift counts as lifted','appeal: lift not tied to this appeal','signing: rule for an address list ignored','signing: an ended key still works here','rotation: no passkey needed','rotation: an ended or revoked key replaced','rotation: without overlap the old key stays','rotation: the new key need not sign','rotation: the new key loses its address list','rotation: the new key never ends','rotation: the new key gets the caller rights','rotation: a test key becomes a live key','rotation: the new key leaves its sub-account','rotation: an agent key becomes a personal key','rotation: product limits lost','rotation: a key approves by itself','rotation: no second factor, and a key may do it'}
for p in one.L:
    if p['id'] in AGAIN: L.append({**p})
assert len(L)==len(AGAIN),(len(L),len(AGAIN))
f='src/auth/auth-service.ts'
m('W lock: the password still changes',I,f,("await assertNotSecurityLocked(this.sql, userId);\n    await this.reserve(userId, 'password');","await this.reserve(userId, 'password');"),("      await assertNotSecurityLocked(tx, userId);\n      const live = IdRow","      const live = IdRow"))
f='src/auth/security-lock.ts'
m('W lock: unlocks without the wait',I,f,('unlocks_at = asked.at + make_interval(secs => ${wait})','unlocks_at = asked.at'))
m('W lock: keeping it locked does not withdraw the request',I,f,('UPDATE account_security_locks SET unlock_requested_at = NULL, unlocks_at = NULL','UPDATE account_security_locks SET unlock_requested_at = unlock_requested_at'))
m('W lock: asking again moves the end',I,f,('if (!open?.holds || open.unlocks_at) return','if (!open?.holds) return'))
m('W lock: unlock asked without a fresh second step',I,'src/security-lock-router.ts',("await stepUp.require(\n              ctx.principal,\n              'identity.step_up.security_lock_unlock',\n              { clientRequestId: input.clientRequestId },\n              input.stepUpApprovalId,\n            );",''),("if (!now.locked || now.unlocksAt) return { ...now, changed: false };","if (!now.locked || now.unlocksAt) return { ...now, changed: false };\n            void input; void stepUp;"))
f='src/controls/founder-controls.ts'
m('W staff freeze: sessions stay',I,f,('await tx`UPDATE sessions SET revoked = true WHERE user_id = ${targetId} AND revoked = false`;',''),nth=0)
m('W staff freeze: keys stay',I,f,("await tx`UPDATE api_keys SET revoked = true, revoked_at = now(), revoked_cause = 'account_freeze' WHERE user_id = ${targetId} AND revoked = false`;",''))
m('W staff freeze: sub-accounts stay',I,f,('await tx`UPDATE sub_accounts SET revoked = true WHERE parent_user_id = ${targetId} AND revoked = false`;',''),nth=0)
m('W staff freeze: other services never hear of it',I,f,('await recordStaffAccountFreeze(tx, { auditId, userId: targetId });',''))
m('W staff freeze: an outdated page may freeze',I,f,("else if (before.version !== input.expectedVersion)\n                result","else if (false)\n                result"),nth=0)
m('W unfreeze: alone, without an approval',I,f,('(unfreeze = await this.consumeUnfreezeApproval(tx, input, targetId, actorId!, clock!.at)).refusal','void unfreeze'))
m('W unfreeze: an approval by the asker counts',I,f,("approval.kind !== 'same_person' &&\n      approver !== null &&\n      approver !== requester &&",'approver !== null &&'),nth=0)
m('W tier: a tier with a blank fee is given',I,f,("if (blank.length > 0) return finish(refused('identity.tier_terms_unset', before, blank), true);",''))
m('W approvals: the asker approves',I,'src/auth/action-approval-service.ts',('if (row.requesterId.toLowerCase() === approverId.toLowerCase()) {','if (false) {'))
f='src/controls/account-limits.ts'
m('W limit override: above the ceiling alone',I,f,('if (above) {','if (false) {'))
m('W limit override: longer than the longest',I,f,("return finish(refused('identity.limit_lifetime_exceeded', current));",';'))
m('W limit override: never ends',I,f,("row.expires_at.getTime() > now.getTime() ? 'active' : 'expired'","'active'"))
f='src/kyc/proof-of-address.ts'
m('W address proof: too old accepted',I,f,("if (ageDays > maxAgeDays) throw new KycPoaError(`The document is older than ${maxAgeDays} days`, 'kyc.poa_too_old', { maxAgeDays });",''))
m('W address proof: blank rule accepted',I,f,("if (!maxAgeDays) throw new KycPoaError('No recency rule is published for proof of address', 'kyc.poa_rule_unset');\n",''),('ageDays > maxAgeDays','maxAgeDays && ageDays > maxAgeDays'),('older than ${maxAgeDays} days','older than ${String(maxAgeDays)} days'))
m('W address proof: country mismatch not marked',I,f,('${input.country !== residence}','${false}'))
m('W address proof: two waiting',I,f,('await this.assertNoneWaiting(tx, userId);',''),('await this.assertNoneWaiting(this.sql, userId);',''))
m('W level request after compliance switched it off',I,'src/kyc/capabilities.ts',('  if (blocked)\n    throw','  if (false && blocked)\n    throw'))
f='src/auth/self-freeze-lift.ts'
m('W self-freeze: lifted without the wait',I,f,("if (!row.due) throw new SelfFreezeLiftError('identity.self_freeze_lift_too_soon', row.available_at, Math.max(1, row.seconds_left ?? 1));",''))
m('W self-freeze: lifted after a theft without a new password',I,f,("if (row.reason === 'compromise' && row.password_renewed_at === null)","if (false)"))
f='src/auth/freeze-link.ts'
m('W self-freeze: sessions and keys stay',I,f,('  await endAllAccess(tx, userId);\n  return { id: made[0]!.id','  return { id: made[0]!.id'))
m('W self-freeze: the mailed link works again',I,f,('if (link.used_at && link.frozen_since) {','if (false) {'))
m('W self-freeze: no password asked',I,'src/auth/auth-service.ts',('await this.proveOwner(input.userId, input);\n    const result = await transaction(this.sql, (tx) => applySelfFreeze','const result = await transaction(this.sql, (tx) => applySelfFreeze'))
m('W self-freeze: a key may freeze',I,'src/auth/auth-service.ts',("if (input.actor.delegated) {\n      throw new AuthError('Sign in yourself to freeze your account","if (false) {\n      throw new AuthError('Sign in yourself to freeze your account"))
f='src/limits/guards.ts'
m('W withdraw: blank limit lets it through',P,f,("if (!base) throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMIT_UNSET, 'refused');","if (!base) { const open = { perTx: 10n ** 30n, rolling24h: 10n ** 30n } as WithdrawalLimit; return { base: open, limit: open }; }"))
m('W withdraw: two at once both pass',P,f,("await ctx.tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.withdrawal_limit:${ctx.userId}`}))`;",''))
m('W withdraw: the 24-hour limit ignored',P,f,(' || compare(leaves, allowance.left24h) > 0',''))
m('W withdraw: the fee not counted to the day',P,f,('const leaves = ctx.amount + (ctx.fee ?? 0n);','const leaves = ctx.amount;'))
m('W withdraw: a founder override ignored',P,f,('limit: inForce(base, side.override)','limit: base'))
f='src/withdrawals/send-out/door.ts'
m('W withdraw: blank depth lets it through',P,f,('if (this.deps.settleDepth === null) {','if (false) {'))
m('W withdraw: no fee quote needed',P,f,('if (!ask.quoteRef) {','if (false) {'))
m('W withdraw: any address, not a saved one',P,f,("if (answer.state === 'ready') return;",'return;'))
f='src/merchant-payout-destination.ts'
m('W payout: to an unverified destination',P,f,("if (life.state === 'unverified') throw new PayoutDestinationUnverifiedError(merchantId, railId);",''))
m('W payout: to a destination still waiting',P,f,("if (life.state === 'held') throw new PayoutDestinationHeldError(merchantId, railId, life.activatesAt!);",''))
f='src/payout-destination-change.ts'
m('W payout: a destination verified without a fresh code',P,f,("if (!approvalId) refuse(STEP_UP_CODE, 'A fresh confirmation is required to change a payout destination');","if (!approvalId) return;"))
m('W payout: verified with another number than saved',P,f,('if (row && !row.verified && (row.kind !== dest.kind || row.ref !== dest.ref)) {','if (false) {'))
