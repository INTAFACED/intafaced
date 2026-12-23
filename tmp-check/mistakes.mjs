// Temporary (project-state#5207): the rules nine deleted walks asserted, each broken once in the version under test.
const S = (pkg) => (id, file, what, ...edits) => ({ id, pkg, file: `services/${pkg}/src/${file}`, what, edits });
const trade = S('svc-trade');
const p2p = S('svc-p2p');
const idn = S('svc-identity');
const camp = S('svc-campaigns');
export default [
  trade('T1', 'spot/tier-passes.ts', 'a replaced pass keeps setting the fee', ["\n       AND (ended_at IS NULL OR ended_at > ${at.toISOString()})", ''], ['ORDER BY starts_at DESC, pass_key', 'ORDER BY starts_at, pass_key']),
  trade('T2', 'spot/tier-passes.ts', 'a pass that has ended keeps setting the fee', ['AND starts_at <= ${at.toISOString()} AND ends_at > ${at.toISOString()}', 'AND starts_at <= ${at.toISOString()}']),
  trade('T3', 'spot/tier-passes.ts', "somebody else's pass sets my fee", ['WHERE user_id = ${userId} AND starts_at <=', 'WHERE ${userId}::text IS NOT NULL AND starts_at <=']),
  trade('T4', 'spot/fee-tier-store.ts', 'a granted pass changes no fee', ['return tierOf(schedule, snapshot, trials, pass);', 'return tierOf(schedule, snapshot, trials, pass && null);']),
  trade('T5', 'spot/tier-passes.ts', 'the sweep ends a pass that still runs', ['WHERE ended_at IS NULL AND ends_at <= ${at.toISOString()}', 'WHERE ended_at IS NULL AND starts_at <= ${at.toISOString()}']),

  p2p('P01', 'advertiser-terms.ts', 'an ad goes up without the advertiser terms accepted (the check itself)', ['if (!(await deps.acceptances.current(userId, current)))', 'if (!(await deps.acceptances.current(userId, current)) && !current)']),
  p2p('P02', 'p2p-service.ts', 'an ad goes up without the advertiser terms accepted (posting never asks)', ['this.advertiserTerms?.assertAccepted(makerId, shownTermsVersion),', 'null,']),
  p2p('P03', 'p2p-service.ts', 'a person below the posting requirements posts, and so does anyone in a currency with none set', ['if (refusal) throw refusal;\n    if (floatingFiat', 'if (floatingFiat']),
  p2p('P04', 'p2p-service.ts', 'a currency with no posting requirements set is open to everybody', ["if (policy === 'unset') {", "if (policy === 'unset') return null;\n    if (policy === 'unset') {"]),
  p2p('P05', 'p2p-service.ts', 'a sell ad for more than the seller has free goes up', ['if (free !== null && compare(totalAmt, free) > 0)', 'if (free !== null && compare(totalAmt, free) > 0 && !asset)']),
  p2p('P06', 'p2p-service.ts', 'a sell ad is raised above what the seller has free', ['if (compare(remainingAmt, free) > 0)', 'if (compare(remainingAmt, free) > 0 && !offer.asset)']),
  p2p('P07', 'p2p-service.ts', 'a floating price is taken on a cash ad, whose price is locked', ['if (cash.size === 0) return;', 'if (cash.size >= 0) return;']),
  p2p('P08', 'p2p-service.ts', 'a buy ad above the largest order for the verification level goes up', ['if (content.buyRange) this.assertBuyAdRange(content.buyRange);', '']),
  p2p('P09', 'p2p-service.ts', 'an ad outside the price band is put back on the board', ["if (preview.status === 'paused' && (await this.outsidePriceBand(preview))) throw outOfBand(this.priceMaxDeviationBps);", '']),
  p2p('P10', 'p2p-service.ts', 'a floating ad goes up with no reference price', ["if (floatingFiat && reference === null) throw noReference(asset, floatingFiat, 'posted');", '']),
  p2p('P11', 'p2p-service.ts', 'a blocked person still writes in the chat of a finished order', ['if (party && isTerminal(trade.status) && (await eitherBlocked(this.sql, trade.buyerId, trade.sellerId)))', 'if (party && !input.senderId)']),
  p2p('P12', 'p2p-service.ts', 'a blocked person takes the ad', ['if (await eitherBlocked(tx, offer.makerId, input.takerId)) {', 'if (!offer.makerId) {']),
  p2p('P13', 'customer-depth.ts', 'the person who was blocked still sees the ads', ['(c.owner_id = ${filter.viewerId ?? null} AND c.peer_id = p2p.offers.maker_id)\n                OR (c.owner_id = p2p.offers.maker_id AND c.peer_id = ${filter.viewerId ?? null})', '(c.owner_id = ${filter.viewerId ?? null} AND c.peer_id = p2p.offers.maker_id)']),
  p2p('P14', 'instrument-service.ts', 'a saved account number is shown whole', ['return compact.length > 6 ? `•••• ${compact.slice(-4)}` : ', 'return compact.length > 6 ? value : ']),
  p2p('P15', 'p2p-service.ts', 'a private ad opens without its link', ["if (open) return { sharedFrom: false };\n      throw new P2pError('This ad is private: it opens only from a link its maker shared', 'p2p.offer_private');", 'return { sharedFrom: false };']),
  p2p('P16', 'p2p-service.ts', 'the daily limit on edits of ads is gone (no money rule)', ['if (quota.remaining <= 0) {', 'if (quota.remaining < -1_000_000) {']),
  p2p('P17', 'p2p-service.ts', 'a decided appeal is decided again (no money rule)', ["AND status = 'submitted' AND user_id <> ${input.actorId}", 'AND user_id <> ${input.actorId}']),
  p2p('P18', 'p2p-service.ts', 'confirming an ad twice posts two', ["requestHash: createHashValue,\n            });\n            if (claim.kind === 'replay' && claim.subjectId) return { replayId: claim.subjectId };", 'requestHash: createHashValue,\n            });']),

  idn('I01', 'affiliates/referral-rebind.ts', 'a person approves their own change of referrer', ['approval = await this.approvals.propose(row.user_id, {', 'approval = await this.approvals.propose(row.to_referrer_id, {']),
  idn('I02', 'affiliates/referral-rebind.ts', 'an approved change makes the operator the referrer, who then earns the commission', ['VALUES (${row.user_id}, ${row.to_referrer_id}, now())`', 'VALUES (${row.user_id}, ${approverId}, now())`']),
  idn('I03', 'affiliates/referral-rebind.ts', 'an approved change of an existing referrer changes nothing', ['UPDATE referral_edges SET referrer_id = ${row.to_referrer_id}, attributed_at', 'UPDATE referral_edges SET referrer_id = ${current}, attributed_at']),
  idn('I04', 'router.ts', 'a customer decides a partner application', ["decidePartner: scopedProcedure('admin:compliance')", "decidePartner: scopedProcedure('identity:write')"], ["            requireMfa(ctx.principal);\n            return operatorPartner(\n", '            return operatorPartner(\n']),
  idn('I05', 'affiliates/partner-application.ts', 'a person with too few qualified invitees applies as a partner', ['if (qualifiedCount < requiredCount) {', 'if (qualifiedCount < 0) {']),
  idn('I06', 'affiliates/partner-application.ts', 'invitees who never verified count for a partner', ["\n      JOIN kyc_records k ON k.user_id = e.user_id AND k.status = 'approved' AND k.tier <> 'none'\n        AND k.reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER}", '']),
  idn('I07', 'affiliates/partner-application.ts', 'a rejected person applies again before the date', ['if (latest?.reapply_at && now.getTime() < latest.reapply_at.getTime()) {', 'if (latest?.reapply_at && now.getTime() < 0) {']),
  idn('I08', 'affiliates/partner-application.ts', 'with the owner’s count not set, everybody may apply', ['if (n === undefined) {', 'if (n === undefined) return 0;\n    if (n === undefined) {']),
  idn('I09', 'affiliates/partner-application.ts', 'somebody whose application is still open sees the partner portal', ["if (latest?.state !== 'approved') throw", 'if (!latest) throw']),
  idn('I10', 'affiliates/partner-application.ts', 'a partner sees the people of others', ['FROM referral_edges e WHERE e.referrer_id = ${userId}\n        UNION ALL', 'FROM referral_edges e WHERE ${userId}::text IS NOT NULL\n        UNION ALL']),
  idn('I11', 'affiliates/partner-application.ts', 'a partner sees people below the programme depth by name', ['rows.filter((r) => r.level <= depth).map(', 'rows.map(']),
  idn('I12', 'router.ts', "a rejected person reads the operator's own notes", ["approvalReason: a.state === 'approved' ? a.decisionReason : null,", 'approvalReason: a.decisionReason,']),
  idn('I13', 'affiliates/commission.ts', 'commission goes to people above the programme depth', ['const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;', 'const maxDepth = DEFAULT_MAX_REFERRAL_DEPTH;']),
  idn('I14', 'affiliates/programme-depth.ts', 'with no programme depth set, commission is still written and paid', ['if (depth === undefined) throw new AffiliateProgrammeDepthUnsetError();\n  if (!Number', 'if (depth === undefined) return DEFAULT_MAX_REFERRAL_DEPTH;\n  if (!Number']),
  idn('I15', 'affiliates/referral-lapse.ts', 'a relationship with no fee for the period never ends and keeps earning', ['WHERE d.last_activity_at + make_interval(secs => ${period}) <= now()', "WHERE d.last_activity_at + make_interval(secs => ${period}) <= now() - interval '10 years'"]),
  idn('I16', 'router.ts', 'signing up from an invitation link records no referrer', ['const referrerId = inviteToken && share ? await share.referrerOf(inviteToken) : null;', 'const referrerId = inviteToken && share ? null : null;']),

  camp('C1', 'referrals.ts', "a person reads the progress of other people's invitees", ['WHERE i.referrer_id = ${referrer}\n      GROUP BY', 'WHERE ${referrer}::text IS NOT NULL\n      GROUP BY']),
  camp('C2', 'tasks.ts', 'a welcome reward is claimed after its window has closed', ["if (window.state === 'expired') throw new CampaignsError('campaigns.claim_expired', 'The welcome window has closed');", '']),
  camp('C3', 'tasks.ts', 'a welcome reward is claimed for a task that is not done', ['if (!doneInWindow(events.get(step.event), window)) {', 'if (!step.event) {']),
];
