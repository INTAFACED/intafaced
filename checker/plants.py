T='services/svc-trade/src/'; TS=T+'spot/trade-service/'; M='crates/svc-matching/src/'
# id, file, find, replace, what a person would notice
P=[
('T01',TS+'order-place.ts',"  if (market.kind === 'spot' && !svc.spotEnabled) {","  if (false && market.kind === 'spot' && !svc.spotEnabled) {",'kill switch for spot no longer stops an order'),
('T02',TS+'order-place.ts',"  if (tif === 'PO' && orderType !== 'limit') {","  if (false && tif === 'PO' && orderType !== 'limit') {",'post-only market order is let through'),
('T03',TS+'order-place.ts',"  if ((input as { reduceOnly?: boolean }).reduceOnly !== true) {\n    const limits","  if ((input as { reduceOnly?: boolean }).reduceOnly === true) {\n    const limits",'owner order limit not asked for a normal order'),
('T04',TS+'order-place.ts',"const personCap = reduces ? null : await svc.openOrdersCapFor(userId, clientOrderId);","const personCap = null as number | null;",'open order cap per person not re-checked at the insert'),
('T05',TS+'order-place.ts',"  await assertEmailProved(svc.emailProof, userId);\n","",'order without a proved email'),
('T06',TS+'order-place.ts',"    await assertSubAccountOwned(svc.subAccounts, userId, input.subAccountId);\n  }\n\n  if (market.paper) {","    void assertSubAccountOwned;\n  }\n\n  if (market.paper) {",'order in somebody else\'s sub-account'),
('T07',TS+'order-place.ts',"input.subAccountId == null && kind !== 'copy.mirror' && !isPlacedForThem(input.clientOrderId);\n\n  await","input.subAccountId == null && !isPlacedForThem(input.clientOrderId);\n\n  await",'copied orders count for the fee tier'),
('T08',TS+'order-place.ts',"    assertSamePlaceCommand(existing, input, orderType, tif);\n","",'same order id with another request is answered as the old order'),
('T09',TS+'fills.ts',"{ maker: maker.feeTier, taker: taker.feeTier },","{ maker: taker.feeTier, taker: taker.feeTier },",'maker pays the taker\'s fee tier'),
('T10',TS+'fills.ts',"const quoteAmount = mul(price, qty, 'floor');\n  if (quoteAmount <= 0n) {","const quoteAmount = mul(price, qty, 'ceil');\n  if (quoteAmount <= 0n) {",'fill amount rounds up'),
('T11',TS+'fills.ts',"makerAttribution, takerAttribution));\n  await stampBooked(svc.sql, market.id, fill.sequence);","makerAttribution, takerAttribution));\n  void stampBooked;",'paid fill never marked as booked'),
('T12',TS+'hold-release.ts',"    await assertFillsPaid(svc, tx, order.id);\n","",'hold released while a fill is unpaid'),
('T13',TS+'hold-release.ts',"  if (recorded >= engineFilled) return;","  if (recorded >= 0n) return;",'cancel ahead of a fill releases the hold'),
('T14',TS+'holds.ts',"    stored.accountId !== order.userId ||\n","",'stored engine request of another account is sent'),
('T15',TS+'holds.ts',"svc.ledger.getTxByKey(orderHoldIdempotencyKey(order.id));","svc.ledger.getTxByKey(`order.hold.mm:${order.id}`);",'unknown hold is looked up under the wrong key'),
('T16',TS+'holds.ts',"if (outcome.order.filledQty > 0n) await svc.publishXp","if (outcome.order.filledQty >= 0n) await svc.publishXp",'points for an order without a fill'),
('T17',TS+'internal.ts',"    order.price === (input.price ?? null) &&\n    order.tif === tif &&\n    order.replacementOf","    order.tif === tif &&\n    order.replacementOf",'retry with another price is taken for the same order'),
('T18',TS+'order-change.ts',"    if (!order || order.userId !== principal.userId) {","    if (!order) {",'amending somebody else\'s order'),
('T19',TS+'order-change.ts',"if ((input as { reduceOnly?: boolean }).reduceOnly !== true) {\n        try {","if ((input as { reduceOnly?: boolean }).reduceOnly === true) {\n        try {",'replace skips the owner order limit'),
('T20',TS+'fill-booking.ts',"               WHEN 'taker' THEN fee_amount - COALESCE((SELECT sum(rebate_amount) FROM booked), 0)","               WHEN 'taker' THEN fee_amount",'affiliate share counts the rebate too'),
('T21',TS+'events.ts',"const makerAccountId = input.makerAccountId?.trim() || makerRow?.userId || '';","const makerAccountId = input.takerAccountId?.trim() || makerRow?.userId || '';",'maker of a fill event is mixed up with the taker'),
('T22',T+'admin/customer-orders.ts',"    requireScope(principal, CUSTOMER_LOOKUP_SCOPE);\n","",'staff without the lookup right read a customer\'s orders'),
('T23',T+'admin/eligibility-rules.ts',"    requireOperatorWrite(principal);","    requireOperator(principal);",'read-only staff set the derivatives identity level'),
('T24',T+'admin/eligibility-rules.ts',"    if (version !== input.expectedVersion) {","    if (false && version !== input.expectedVersion) {",'stale version of the identity level overwrites a newer one'),
('T25',T+'admin/eligibility-rules.ts',"    const consumed = await consumeApproval(this.deps.approvals, {","    const consumed = await (async (..._a: unknown[]) => ({ approverId: principal.userId }))(this.deps.approvals, {",'identity level set without a second person'),
('T26',T+'admin/service.ts',"    const consumed = await consumeApproval(this.deps.approvals, {\n      approvalId: input.approvalId,\n      actionType: 'trade.mass_cancel',","    const consumed = await (async (..._a: unknown[]) => ({ approverId: principal.userId }))(this.deps.approvals, {\n      approvalId: input.approvalId,\n      actionType: 'trade.mass_cancel',",'emergency cancel without a second person'),
('T27',T+'futures/futures-jobs.ts',"policy: { maxAgeMs: 0 } });\n  const getPublishedRate","policy: { maxAgeMs: 1 } });\n  const getPublishedRate",'computed funding rate goes stale at once'),
('T28',T+'spot/hold-account.ts',"orderHoldAccount(order.userId, order.holdAsset, order.id)","orderHoldAccount(order.userId, order.holdAsset, order.userId)",'hold is read from the wrong account'),
('W01','services/svc-ws/src/gateway-policy.ts',"  if (isNativeL3Ask(params)) return DEPTH_L3_UNAVAILABLE;\n","  void isNativeL3Ask;\n",'order-by-order question gets a level book'),
('W02','services/svc-ws/src/private/gateway.ts',"                if (inboundClosed || !lease.isCurrent()) return;","                if (inboundClosed) return;",'socket of a withdrawn sign-in still answers'),
('W03','services/svc-ws/src/private/gateway.ts',"                    lease.revoke();\n                    inboundClosed = true;\n                    closeUnauthorized(ws);","                    inboundClosed = true;",'dead credential keeps its private stream'),
('E01',M+'book/wire.rs','    "strike",\n    "expiry",\n    "exercise",','    "expiry",\n    "exercise",','order with a strike runs as a plain order'),
('E02',M+'door/mod.rs','                gone_refuse(name, raw)?;','                let _ = gone_refuse(name, raw);','door takes an order of a removed kind'),
('E03',M+'book/wire.rs','    if let Some(key) = gone(order, GONE) {\n        return Err','    if let Some(key) = gone(order, &[]) {\n        return Err','old journal order of a removed kind is replayed as another order'),
('E04',M+'book/order_book.rs','                Some(p) if p <= Amount::ZERO => {\n                    return Some(Reject::new(\n                        "invalid_price",\n                        "price must','                Some(p) if p < Amount::ZERO => {\n                    return Some(Reject::new(\n                        "invalid_price",\n                        "price must','order at price zero'),
('E05',M+'engine/mod.rs','        if let Some(r) = mode_refusal(&self.modes, market_id, id) {\n            return Ok(SubmitResult::refused(r));\n        }\n        let m = market_id;','        let m = market_id;','halted market takes an order'),
('E06',M+'engine/mod.rs','            ("order", to_wire(order, lifecycle_proof)),','            ("order", to_wire(order, None)),','journal loses the proof of an order'),
('E07',M+'engine/mod.rs','        let ids = book.owned_order_ids(account_id, side);','        let ids = book.owned_order_ids(account_id, None);','cancel of one side cancels both'),
('E08',M+'book/triggers.rs','        let amended = self.amend_core(cmd, now);','        let amended = self.amend_core(cmd, None);','amend loses the engine clock'),
('E09',M+'journal/replay.rs','            ("mass_cancel", _) => books.mass_cancel(market_id, record),','            ("mass_cancel", _) => {}','cancelled orders come back after a restart'),
('E10',M+'engine/durable.rs','                    self.in_flight.retain(|r| order_id(r) != Some(id));','                    let _ = id;','finished actions stay open after a restart'),
]
F='services/svc-trade/src/futures/'; A='services/svc-trade/src/admin/'
P+=[
('T29',F+'derivatives-eligibility.ts',"  return TIER_RANK[tier as EligibilityTier] >= TIER_RANK[required];","  return true;",'any identity level is enough for a leveraged position'),
('T30',F+'derivatives-eligibility.ts',"  if (!rules) {\n","  if (!rules) return;\n  if (!rules) {\n",'no level published lets everybody in'),
('T31',F+'position-service.ts',"    if (this.deps.assertDerivativesAccess) {","    if (false && this.deps.assertDerivativesAccess) {",'opening a position does not ask the level'),
('T32',F+'matched-orders.ts',"if (this.deps.assertDerivativesAccess && input.reduceOnly !== true) {","if (false && this.deps.assertDerivativesAccess && input.reduceOnly !== true) {",'a futures order does not ask the level'),
('T33',A+'eligibility-rules.ts',"const consumed = await consumeApproval(this.deps.approvals, {","const consumed = await (async (_a: unknown, _b: unknown) => ({ approverId: principal.userId }))(this.deps.approvals, {",'one person changes the level alone'),
('T34',A+'eligibility-rules.ts',"    if (version !== input.expectedVersion) {","    if (false && version !== input.expectedVersion) {",'a stale change of the level is written'),
('T35',A+'feed-health.ts',"        ? 'stale'\n","        ? 'live'\n",'an old price feed reads as live'),
('T36','services/svc-trade/src/index.ts',"  assertDerivativesAccess: derivativesGate,\n","",'the level gate is not wired in'),
]

def check(root='.'):
    bad=0
    for i,f,a,b,w in P:
        n=open(root+'/'+f).read().count(a)
        if n!=1: bad+=1; print('NOT ONCE',i,n,f)
    print(len(P),'plants',bad,'do not fit'); return bad
if __name__=='__main__': raise SystemExit(check())
