// Temporary: the second batch, aimed at code whose direct tests all leave with the cut.
export const batch2 = (m, F, S, A) => {
  const own = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own2');
  const X = F + 'trade/screen/futures/exit-figures.ts';
  own(
    'b-exit-fee',
    'trade',
    X,
    `ours === null ? null : add(taker, ours);`,
    `ours === null ? null : taker;`,
    'the result of closing leaves our own fee out',
  );
  own(
    'b-exit-size',
    'trade',
    X,
    `return str(rests < whole ? rests : whole);`,
    `return str(whole);`,
    'an exit order for part of the position is shown as closing all of it',
  );
  own(
    'b-exit-side',
    'trade',
    X,
    `      o.side === (position.side === 'long' ? 'sell' : 'buy') &&\n      o.reduceOnly &&`,
    `      o.side === (position.side === 'long' ? 'sell' : 'buy') &&`,
    'an order that opens a position is shown as its stop',
  );
  own('b-exit-r', 'trade', X, 'return `${sign}${abs / 100n}', 'return `${abs / 100n}', 'a loss in risk units loses its minus sign');
  const R = F + 'trade/screen/futures/risk-strip.ts';
  own('b-risk-sign', 'trade', R, `return p.side === 'long' ? made : -made;`, `return made;`, 'a short position counts a loss as a gain');
  own(
    'b-risk-side',
    'trade',
    R,
    `order.side === against && order.reduceOnly && order.trigger?.state === 'waiting'`,
    `order.side === against && order.trigger?.state === 'waiting'`,
    'an opening order counts as protection in the risk totals',
  );
  own(
    'b-risk-nostop',
    'trade',
    R,
    `ifStops: stops.none.length > 0 || stops.total === null ? null : str(stops.total),`,
    `ifStops: stops.total === null ? null : str(stops.total),`,
    'the loss at the stops is shown while a position has no stop',
  );
  own(
    'b-risk-round',
    'trade',
    R,
    `const lots = div(value, lot, 'ceil');`,
    `const lots = div(value, lot, 'floor');`,
    'the smallest size is rounded the wrong way',
  );
  const VR = F + 'trade/screen/futures/VenueRoutes.tsx';
  own(
    'b-route-venue',
    'trade',
    VR,
    `const answer = await run(intent, { venueId: chosen.venueId });`,
    `const answer = await run(intent);`,
    'the order goes to another venue than the reviewed one',
  );
  own(
    'b-route-price',
    'trade',
    VR,
    `if (!chosen || busy || holds.waits || priceExpired?.()) return;`,
    `if (!chosen || busy || holds.waits) return;`,
    'confirm no longer looks whether the price went old',
  );
  own(
    'b-route-wait',
    'trade',
    VR,
    `if (!chosen || busy || holds.waits || priceExpired?.()) return;`,
    `if (!chosen || busy || priceExpired?.()) return;`,
    'confirm no longer respects the waiting rule',
  );
  own(
    'b-route-approve',
    'trade',
    VR,
    `if (answer.kind === 'outcome' && answer.outcome.accepted) {\n        setStep('review');`,
    `if (answer.kind === 'outcome') {\n        setStep('review');`,
    'the order is sent although the fee approval was refused',
  );
  const AV = F + 'trade/positions/AllVenuesPositions.tsx';
  own(
    'b-all-side',
    'trade',
    AV,
    `side: p.side === 'long' ? 'sell' : 'buy',\n            type: 'limit',`,
    `side: p.side === 'long' ? 'buy' : 'sell',\n            type: 'limit',`,
    'close everything adds to the positions',
  );
  own(
    'b-all-reduce',
    'trade',
    AV,
    "timeInForce: 'IOC',\n            reduceOnly: true,\n            clientOrderKey: keys.close(owner, p.symbol, `all${i}",
    "timeInForce: 'IOC',\n            reduceOnly: false,\n            clientOrderKey: keys.close(owner, p.symbol, `all${i}",
    'close everything can open the other side',
  );
  own(
    'b-all-venue',
    'trade',
    AV,
    `builderFee: null,\n          },\n          { venueId: row.venue.id },\n        );\n        setResults({ ...out });`,
    `builderFee: null,\n          },\n        );\n        setResults({ ...out });`,
    'close everything sends every close to one venue',
  );
  own(
    'b-all-refused',
    'trade',
    AV,
    `if (answer.kind !== 'outcome' || !answer.outcome.accepted) refusedOn.set(v.id, answer);`,
    `if (answer.kind === 'outcome' && !answer.outcome.accepted) refusedOn.set(v.id, answer);`,
    'closing goes on after an approval with an unknown answer',
  );
  own(
    'b-margin-dir',
    'trade',
    AV,
    `if (!d || d.direction !== direction || d.amount !== canonical) draft.current`,
    `if (!d || d.direction !== direction) draft.current`,
    'another margin amount goes out under the earlier key',
  );
  own(
    'b-lev-cap',
    'trade',
    AV,
    `if (cap !== null && bps > cap)`,
    `if (cap !== null && bps > cap * 10)`,
    'leverage above the cap passes the form',
  );
  own(
    'b-sub-key',
    'money',
    AV,
    'const of = `${sub}|${direction}|${exact}`;',
    'const of = `${sub}|${direction}`;',
    'a second move of another amount reuses the first key',
  );
  own(
    'b-sub-negative',
    'money',
    AV,
    `if (exact === '0' || exact.startsWith('-')) return setProblem(t('enterAmount'));`,
    `if (exact === '0') return setProblem(t('enterAmount'));`,
    'a negative move between own accounts is accepted',
  );
  const CO = F + 'trade/screen/desk/VenueConditionalOrders.tsx';
  own(
    'b-cond-twice',
    'trade',
    CO,
    `  async function place() {\n    if (busy.current) return;`,
    `  async function place() {`,
    'a conditional order can be placed twice',
  );
  own(
    'b-cond-refused',
    'trade',
    CO,
    `if (refused) return setRefusal(refused);\n        if (made.prepared.venueClientOrderId)`,
    `if (made.prepared.venueClientOrderId)`,
    'a refused conditional order says placed',
  );
  own(
    'b-cond-modify',
    'trade',
    CO,
    `if (o.kind === 'stop_limit' || o.limitPrice !== null) body.limitPrice = canonical(limit);`,
    ``,
    'a changed limit price is dropped without a word',
  );
  const CH = F + 'trade/screen/desk/VenueChartOrders.tsx';
  own(
    'b-chart-reduce',
    'trade',
    CH,
    `reduceOnly: order.reduceOnly,`,
    `reduceOnly: false,`,
    'dragging a closing order turns it into an opening one',
  );
  own(
    'b-chart-size',
    'trade',
    CH,
    `amount: order.remaining,`,
    `amount: order.amount,`,
    'dragging a part-filled order asks for its full size again',
  );
  own(
    'b-chart-lost',
    'trade',
    CH,
    `if (answer.kind === 'unknown') {\n      setLost(intent);`,
    `if (answer.kind === 'unknown') {\n      placeDraft.current = null;`,
    'an order with a lost answer cannot be sent again safely',
  );
  own(
    'b-chart-far',
    'trade',
    CH,
    `if (check.kind === 'beyond') return setMove(`,
    `if (check.kind === 'beyond' && last === null) return setMove(`,
    'a drag far from the market skips the warning',
  );
  const VS = F + 'trade/venue/VenueSession.tsx';
  own(
    'b-sess-unknown',
    'signin',
    VS,
    `if (result.answer === 'unknown') return { tone: 'status', text: t('Session unknown') };`,
    `if (result.answer === 'unknown') return null;`,
    'a trading session with an unknown answer says nothing',
  );
  own(
    'b-sess-end',
    'signin',
    VS,
    `if (!sent.ok && sent.reason !== 'uncertain') setSaid(`,
    `if (!sent.ok && sent.reason === 'uncertain') setSaid(`,
    'ending a trading session that failed stays silent',
  );
  own(
    'b-sess-wanted',
    'signin',
    VS,
    `return code === SESSION_NEEDED && Boolean(desk?.owner) && desk?.session.on === true && desk.session.signing.live === null;`,
    `return false;`,
    'nobody is asked to start a session when one is needed',
  );
  const GC = F + 'pay/screen/GlobalCard.tsx';
  own(
    'b-global-rate',
    'money',
    GC,
    `if (!unsettled && (!liveQuote || !(deadline > Date.now()))) {`,
    `if (!unsettled && !liveQuote) {`,
    'a bank send goes out at an expired rate',
  );
  own(
    'b-global-unknown',
    'money',
    GC,
    `const unknown = !result.ok && (result.reason === 'uncertain' || result.code === 'bank.global_outcome_unknown');`,
    `const unknown = false;`,
    'a bank send with an unknown answer says it failed',
  );
  own(
    'b-global-stepup',
    'signin',
    GC,
    `if (!approved.ok) {\n      setBusy(null);\n      const key`,
    `if (!approved.ok && approved.code) {\n      setBusy(null);\n      const key`,
    'a failed second step without a code does not stop the send',
  );
  const CE = F + 'pay/personal/ContractEscrow.tsx';
  own(
    'b-deal-address',
    'money',
    CE,
    `if (step.input.action !== 'approve' && !sameContract(call.data.to, terms.escrow)) return t('contractChanged');`,
    ``,
    'the deal is sent to another contract than the agreed one',
  );
  own(
    'b-deal-judge',
    'money',
    CE,
    `if (step.input.action === 'open' && !namesJudge(call.data.data, terms.judge)) return t('contractChanged');`,
    ``,
    'a deal opens with another judge',
  );
  own(
    'b-deal-funding',
    'money',
    CE,
    `return current.data.status === 'created' ? { go: true } : { go: false, why: null };`,
    `return { go: true };`,
    'the seller locks money for an order that was cancelled',
  );
  own(
    'b-deal-kept',
    'money',
    CE,
    `if (kept && kept.dealId !== id) {`,
    `if (kept && kept.dealId === null) {`,
    'a second deal is locked beside the first',
  );
  own(
    'b-deal-pay',
    'money',
    CE,
    `(otherContract || state === 'refunded' || deal.resource.status === 'failed');`,
    `(otherContract || deal.resource.status === 'failed');`,
    'a buyer is not told to stop paying after a refund',
  );
  const TO = F + 'pay/personal/TakeOffer.tsx';
  own(
    'b-take-role',
    'money',
    TO,
    `const buying = takerRole(offer) === 'buyer';\n  const fee`,
    `const buying = takerRole(offer) === 'seller';\n  const fee`,
    'the review swaps what you pay and what you get',
  );
  own(
    'b-take-net',
    'money',
    TO,
    'const net = `${num.exact(quote.netAmount)} ${offer.asset}`;',
    'const net = `${num.exact(quote.amount)} ${offer.asset}`;',
    'the amount you receive forgets the fee',
  );
  const SM = F + 'pay/screen/send-model.ts';
  own(
    'b-send-locked',
    'money',
    SM,
    `if (!Number.isFinite(until) || until > nowMs) return false;`,
    `if (!Number.isFinite(until)) return false;`,
    'money that is still locked is offered to send',
  );
  const CL = F + 'protocol/wallet/ClaimLinksPanel.tsx';
  own(
    'b-claim-proof',
    'money',
    CL,
    `!held?.ok ||\n        held.data.link.state !== 'open' ||`,
    `held?.ok === false ||\n        (held?.ok && held.data.link.state !== 'open') ||`,
    'a claim link is handed out although the money never arrived',
  );
  own(
    'b-claim-gate',
    'permission',
    CL,
    `if (outcome.kind === 'refused') return setProblem(tw(outcome.key));\n    if (outcome.kind === 'needed') return setGate(`,
    `if (outcome.kind === 'needed') return setGate(`,
    'a refused wallet still makes a claim link',
  );
  const PF = F + 'protocol/wallet/PermitForm.tsx';
  own(
    'b-permit-gate',
    'permission',
    PF,
    `if (!representation.data.accepted) return setOutcome(`,
    `if (!representation.data) return setOutcome(`,
    'a permit is signed before the required statement',
  );
  const DA = F + 'public/DeviceApproval.tsx';
  own(
    'b-device-valid',
    'signin',
    DA,
    `if (!validAuthSession(answer.data)) {`,
    `if (!answer.data) {`,
    'a broken session from the new-device step signs in',
  );
  own(
    'b-device-done',
    'signin',
    DA,
    `    if (done.current) return;\n    if (inFlight.current) {`,
    `    if (inFlight.current) {`,
    'the new-device step goes on asking after sign-in',
  );
  own('b-device-final', 'signin', DA, `if (FINAL.has(answer.code ?? '')) setFinal(true);`, ``, 'an expired device code keeps being asked');
  const TD = F + 'account/TrustedDevices.tsx';
  own(
    'b-trust-stepup',
    'signin',
    TD,
    `const approval = await confirmWithStepUp(api, approveStepUp(pending.id), how);`,
    `const approval = await confirmWithStepUp(api, removeStepUp(pending.id, pending.id), how);`,
    'approving a device asks for the second step of removing one',
  );
  const DF = F + 'money/DepositFunding.tsx';
  own(
    'b-dep-ack',
    'money',
    DF,
    `disabled={!acknowledged || state.kind === 'loading'}`,
    `disabled={state.kind === 'loading'}`,
    'a deposit address shows before the network warning is accepted',
  );
  own(
    'b-dep-halt',
    'money',
    DF,
    `      {off ? (\n        <div className="bd-address" role="alert" data-testid="deposit-halted">`,
    `      {off && !network ? (\n        <div className="bd-address" role="alert" data-testid="deposit-halted">`,
    'a stopped network still gives a deposit address',
  );
  own(
    'b-dep-memo',
    'money',
    DF,
    `          {memo && (\n            <div role="note">`,
    `          {memo && qrPayload && (\n            <div role="note">`,
    'the memo that a deposit needs is hidden',
  );
  const WA = F + 'money/WithdrawalApprovals.tsx';
  own(
    'b-wa-own',
    'permission',
    WA,
    `{!own && request.status === 'pending' && <Decision request={request} />}`,
    `{request.status === 'pending' && <Decision request={request} />}`,
    'somebody can approve their own withdrawal on the screen',
  );
  const PM = F + 'pay/portal/money/model.ts';
  own('b-payout-unknown', 'money', PM, `if (!approvalsKnown) return 'unknown';`, ``, 'a payout with unread approvals reads as ready');
  own('b-payout-rejected', 'money', PM, `if (approval?.status === 'rejected') return 'rejected';`, ``, 'a rejected payout reads as ready');
  const PW = S + 'shared/password.ts';
  own('b-pw-match', 'signin', PW, `if (password !== confirm) return 'mismatch';`, ``, 'two different passwords are accepted');
  const EW = F + 'protocol/embedded-wallet/use-embedded-wallet.ts';
  own(
    'b-wallet-second',
    'money',
    EW,
    `if (latest.data.wallet) return setMade({ wallet: latest.data.wallet, provider: latest.data.provider });`,
    ``,
    'a person who has a wallet gets a second one',
  );
  const SG = F + 'account/security-guards.ts';
  own(
    'b-guard-block',
    'signin',
    SG,
    `(row) => row.state === 'sent' && row.kind !== 'options'`,
    `(row) => row.state === 'sent' && row.kind === 'options'`,
    'a second passkey change goes out while the first has no answer',
  );
  // staff
  own(
    'b-st-freeze-unc',
    'staff',
    A + 'lib/ledger-freeze-contract.ts',
    `return { ok: false, status, state: null, detail: message, code: errorCode, uncertain: true, intent };`,
    `return { ok: false, status, state: null, detail: message, code: errorCode, uncertain: false, intent };`,
    'a freeze with an unknown answer reads as not done',
  );
  own(
    'b-st-kill-mismatch',
    'staff',
    A + 'lib/control-plane-contract.ts',
    `    snapshot.disabledModules.includes(intent.module) !== intent.disabled\n`,
    `    false\n`,
    'switching a module off says done while it is still on',
  );
  own(
    'b-st-same',
    'staff',
    A + 'lib/trade-ops/approvals-calls.ts',
    `if (a.verb !== 'revoke' && a.knownRequesterId &&`,
    `if (a.verb === 'revoke' && a.knownRequesterId &&`,
    'the person who asked can approve it',
  );
  own(
    'b-st-hash',
    'staff',
    A + 'lib/trade-ops/approvals-calls.ts',
    `a.verb === 'approve' ? { approvalId: a.approvalId, expectedPayloadHash: a.expectedPayloadHash } : { approvalId: a.approvalId };`,
    `{ approvalId: a.approvalId };`,
    'an approval no longer names what was read',
  );
  own(
    'b-st-pay-unc',
    'staff',
    A + 'lib/merchants/pay-call.ts',
    `  } catch {\n    return { kind: 'unavailable', uncertain: method === 'POST', requestId: null };`,
    `  } catch {\n    return { kind: 'unavailable', uncertain: false, requestId: null };`,
    'a merchant change with a lost answer reads as not done',
  );
  own(
    'b-st-support-get',
    'staff',
    A + 'app/api/support/route.ts',
    `  const session = await adminBffSession(request);\n  if (session instanceof Response) return session;\n\n  const url`,
    `  const session = (await adminBffSession(request)) as Exclude<Awaited<ReturnType<typeof adminBffSession>>, Response>;\n\n  const url`,
    'the support tickets answer without a staff session',
  );
  own(
    'b-st-support-post',
    'staff',
    A + 'app/api/support/route.ts',
    `  const session = await adminBffSession(request);\n  if (session instanceof Response) return session;\n\n  let raw`,
    `  const session = (await adminBffSession(request)) as Exclude<Awaited<ReturnType<typeof adminBffSession>>, Response>;\n\n  let raw`,
    'a support write goes on without a staff session',
  );
  own(
    'b-st-fee-now',
    'staff',
    A + 'lib/trade-ops/fees-versions-model.ts',
    `.filter((r) => Date.parse(r.effectiveAt) <= at)`,
    `.filter((r) => Date.parse(r.effectiveAt) >= at)`,
    'a planned fee is shown as the fee in force',
  );
  own(
    'b-st-bps',
    'staff',
    A + 'lib/trade-ops/fees-versions-model.ts',
    "return `${n / 100n}.${String(n % 100n).padStart(2, '0')}% (${bps} bps)`;",
    'return `${n / 100n}.${String(n % 100n)}% (${bps} bps)`;',
    'a fee of 5 hundredths of a percent reads as half a percent',
  );
};
