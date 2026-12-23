D='services/svc-token/src/'; S=D+'token-service.ts'; R=D+'router.ts'; E=D+'economics/staking.ts'; I=D+'internal-stake.ts'
P=[
('K01',S,"          if (fresh && refusedWith(err, ['ledger.insufficient_funds'])) {","          if (refusedWith(err, ['ledger.insufficient_funds'])) {",'a retried stake that is refused deletes the claim of money that may be booked'),
('K02',S,"          if (fresh && refusedWith(err, ['ledger.insufficient_funds'])) {","          if (fresh) {",'an unknown answer of the ledger deletes the claim of booked money'),
('K03',S,"existing.user_id !== input.userId || amount","amount",'somebody else\'s stake id is taken over'),
('K04',S,"existing.user_id !== input.userId || amount !== input.amount || existing.tier","existing.user_id !== input.userId || existing.tier",'the same stake id with another amount is accepted'),
('K05',S,"        if (row.status === 'active' && !isUnlocked(row.tier, row.started_at, now)) {","        if (false && row.status === 'active' && !isUnlocked(row.tier, row.started_at, now)) {",'a locked stake can be taken out'),
('K06',S,"        if (book !== recorded && !retryingCommittedUnstake) {","        if (false && book !== recorded && !retryingCommittedUnstake) {",'taking out ignores that the ledger holds another amount'),
('K07',S,"        const retryingCommittedUnstake = row.status === 'unstaking' && book === 0n;","        const retryingCommittedUnstake = false;",'after a lost answer the stake never closes'),
('K08',S,"    await this.ledger.postRecipe({\n      recipe: 'unstake',\n      input: {\n        stakeId: claimed.id,\n        userId: claimed.userId,\n        assetId: this.assetId,\n        amount: formatAmount(claimed.amount),\n        tier: claimed.tier,\n      },\n    });","    await this.ledger.postRecipe({\n      recipe: 'unstake',\n      input: {\n        stakeId: claimed.id,\n        userId: claimed.userId,\n        assetId: this.assetId,\n        amount: formatAmount(claimed.amount),\n        tier: claimed.tier,\n      },\n    }).catch(() => undefined);",'the stake closes although the ledger did not pay it back'),
('K09',R,"          assertSelf(userId, existing.userId);\n","",'anybody can take out somebody else\'s stake'),
('K10',R,"    stake: scopedProcedure('token:stake', { module: 'token' })","    stake: scopedProcedure('token:read', { module: 'token' })",'a read-only sign-in can stake'),
('K11',R,"    unstake: scopedProcedure('token:stake', { module: 'token' })","    unstake: scopedProcedure('token:read', { module: 'token' })",'a read-only sign-in can take out a stake'),
('K12',R,"    stake: scopedProcedure('token:stake', { module: 'token' })","    stake: scopedProcedure('token:stake')",'staking no longer asks region and identity level'),
('K13',R,"    unstake: scopedProcedure('token:stake', { module: 'token' })","    unstake: scopedProcedure('token:stake')",'taking out no longer asks region and identity level'),
('K14',R,"      publish: scopedProcedure('admin:write')","      publish: scopedProcedure('admin:read')",'read-only staff set the fee discount'),
('K15',R,"            const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);","            const confirmOperatorId = consumed.approverId;",'one person sets the fee discount alone'),
('K16',S,"      if (previousVersion !== input.expectedVersion) {","      if (false && previousVersion !== input.expectedVersion) {",'an old approval overwrites a newer fee discount'),
('K17',I,"      }).service === null","      }).service === undefined",'the stake door answers anybody without credentials'),
('K18',S,"      SELECT id, amount FROM token.stakes WHERE user_id = ${userId} AND status = 'active' ORDER BY id","      SELECT id, amount FROM token.stakes WHERE user_id = ${userId} AND status IN ('active', 'closed') ORDER BY id",'a stake taken out still counts'),
('K19',S,"      if (book !== recorded) {","      if (false && book !== recorded) {",'the discount follows our table and not the ledger'),
('K20',E,"    if (stakedAmount >= step.minStake && step.discountBps > discount) discount","    if (stakedAmount > step.minStake && step.discountBps > discount) discount",'exactly on the step gives no discount'),
('K21',E,"  return Math.min(discount, MAX_FEE_DISCOUNT_BPS);","  return discount;",'the ceiling of the discount is gone'),
('K22',E,"    if (tier && stakedAmount >= tier.minStake) return tier;","    if (tier && stakedAmount > tier.minStake) return tier;",'exactly on the step gives the lower level'),
('K23',S,"        if (err instanceof TokenError && err.code === 'token.params_unset') return null;\n","        if (err instanceof TokenError && err.code === 'token.params_unset') return { basis: 'staked' as const, tiers: [{ minStake: 0n, discountBps: 0 }] };\n",'a discount that is not set is answered as zero'),
('K24',E,"  m3: { lockDays: 90,","  m3: { lockDays: 9,",'the three-month lock lasts nine days'),
('K25',S,"             WHERE user_id = ${userId} AND status = ${status}","             WHERE (user_id = ${userId} OR true) AND status = ${status}",'the list shows other people\'s stakes'),
('K26',S,"          { idempotencyKey: `token.stake:${row.id}` },","          { idempotencyKey: `token.stake:${row.id}:${Date.now()}` },",'a repeated stake is announced twice'),
('K27',R,"          if (amount <= 0n) {","          if (amount < 0n) {",'a stake of zero is accepted'),
('K28',S,"      if (feeDiscountScheduleBlank(raw)) {" if False else "    if (feeDiscountScheduleBlank(raw)) {\n      throwParamsUnset('token_params.fee_discount_schedule');\n    }","    if (feeDiscountScheduleBlank(raw)) return { basis: 'staked', tiers: [{ minStake: 0n, discountBps: 5_000 }] };",'an unset discount becomes half price'),
]
def check(root):
    bad=0
    for i,f,a,b,w in P:
        n=open(root+'/'+f).read().count(a)
        if n!=1: bad+=1; print('NOT ONCE',i,n)
    print(len(P),'plants',bad,'do not fit')
if __name__=='__main__':
    import sys; check(sys.argv[1])
