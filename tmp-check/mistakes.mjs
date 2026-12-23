// Temporary (project-state#5207): the mistakes no kept test noticed in the first exam, planted again on the version with the new tests.
const S = (pkg) => (id, file, what, ...edits) => ({ id, pkg, file: `services/${pkg}/src/${file}`, what, edits });
const p2p = S('svc-p2p');
const idn = S('svc-identity');
const camp = S('svc-campaigns');
const A = (id, file, what, ...edits) => ({ id, pkg: 'customer', file: `apps/customer/src/${file}`, what, edits });
export default [
  p2p('P01', 'advertiser-terms.ts', 'an ad goes up without the advertiser terms accepted (the check itself)', ['if (!(await deps.acceptances.current(userId, current)))', 'if (!(await deps.acceptances.current(userId, current)) && !current)']),
  p2p('P02', 'p2p-service.ts', 'an ad goes up without the advertiser terms accepted (posting never asks)', ['this.advertiserTerms?.assertAccepted(makerId, shownTermsVersion),', 'null,']),
  p2p('P03', 'p2p-service.ts', 'a person below the posting requirements posts, and so does anyone in a currency with none set', ['if (refusal) throw refusal;\n    if (floatingFiat', 'if (floatingFiat']),
  p2p('P04', 'p2p-service.ts', 'a currency with no posting requirements set is open to everybody', ["if (policy === 'unset') {", "if (policy === 'unset') return null;\n    if (policy === 'unset') {"]),
  p2p('P07', 'p2p-service.ts', 'a floating price is taken on a cash ad, whose price is locked', ['if (cash.size === 0) return;', 'if (cash.size >= 0) return;']),
  p2p('P10', 'p2p-service.ts', 'a floating ad goes up with no reference price', ["if (floatingFiat && reference === null) throw noReference(asset, floatingFiat, 'posted');", '']),
  p2p('P11', 'p2p-service.ts', 'a blocked person still writes in the chat of a finished order', ['if (party && isTerminal(trade.status) && (await eitherBlocked(this.sql, trade.buyerId, trade.sellerId)))', 'if (party && !input.senderId)']),
  p2p('P13', 'customer-depth.ts', 'the person who was blocked still sees the ads', ['(c.owner_id = ${filter.viewerId ?? null} AND c.peer_id = p2p.offers.maker_id)\n                OR (c.owner_id = p2p.offers.maker_id AND c.peer_id = ${filter.viewerId ?? null})', '(c.owner_id = ${filter.viewerId ?? null} AND c.peer_id = p2p.offers.maker_id)']),
  idn('I01', 'affiliates/referral-rebind.ts', 'a person approves their own change of referrer', ['approval = await this.approvals.propose(row.user_id, {', 'approval = await this.approvals.propose(row.to_referrer_id, {']),
  idn('I02', 'affiliates/referral-rebind.ts', 'an approved change makes the operator the referrer, who then earns the commission', ['VALUES (${row.user_id}, ${row.to_referrer_id}, now())`', 'VALUES (${row.user_id}, ${approverId}, now())`']),
  idn('I03', 'affiliates/referral-rebind.ts', 'an approved change of an existing referrer changes nothing', ['UPDATE referral_edges SET referrer_id = ${row.to_referrer_id}, attributed_at', 'UPDATE referral_edges SET referrer_id = ${current}, attributed_at']),
  idn('I05', 'affiliates/partner-application.ts', 'a person with too few qualified invitees applies as a partner', ['if (qualifiedCount < requiredCount) {', 'if (qualifiedCount < 0) {']),
  idn('I06', 'affiliates/partner-application.ts', 'invitees who never verified count for a partner', ["\n      JOIN kyc_records k ON k.user_id = e.user_id AND k.status = 'approved' AND k.tier <> 'none'\n        AND k.reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER}", '']),
  idn('I07', 'affiliates/partner-application.ts', 'a rejected person applies again before the date', ['if (latest?.reapply_at && now.getTime() < latest.reapply_at.getTime()) {', 'if (latest?.reapply_at && now.getTime() < 0) {']),
  idn('I08', 'affiliates/partner-application.ts', 'with the owner’s count not set, everybody may apply', ['if (n === undefined) {', 'if (n === undefined) return 0;\n    if (n === undefined) {']),
  idn('I12', 'router.ts', "a rejected person reads the operator's own notes", ["approvalReason: a.state === 'approved' ? a.decisionReason : null,", 'approvalReason: a.decisionReason,']),
  idn('I13', 'affiliates/commission.ts', 'commission goes to people above the programme depth', ['const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;', 'const maxDepth = DEFAULT_MAX_REFERRAL_DEPTH;']),
  camp('C1', 'referrals.ts', "a person reads the progress of other people's invitees", ['WHERE i.referrer_id = ${referrer}\n      GROUP BY', 'WHERE ${referrer}::text IS NOT NULL\n      GROUP BY']),
  camp('C2', 'tasks.ts', 'a welcome reward is claimed after its window has closed', ["if (window.state === 'expired') throw new CampaignsError('campaigns.claim_expired', 'The welcome window has closed');", '']),
  idn('I02b', 'affiliates/referral-rebind.ts', 'an approved change of an existing referrer moves the person to the operator', ['UPDATE referral_edges SET referrer_id = ${row.to_referrer_id}, attributed_at', 'UPDATE referral_edges SET referrer_id = ${approverId}, attributed_at']),
  A('A1', 'features/public/way-in/AboutYou.tsx', 'signing up from an invitation link sends no invitation, so the inviter gets no credit', ['        ...(invite ? { inviteToken: invite } : {}),\n', '']),
  A('A2', 'features/public/Invitation.tsx', "the invitation's Create account button loses the invitation", ['href={`/register?invite=${encodeURIComponent(parsed.data)}`}', "href={'/register'}"]),
  A('A3', 'app/App.tsx', 'the sign-up sheet opened by an invitation address forgets the invitation', ["openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });", "openWayIn({ step: 'start', email, returnTo: hasReturn ? destination : undefined });"]),
];
