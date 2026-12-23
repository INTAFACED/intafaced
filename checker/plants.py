# Each plant: (id, what, new file, find, put, old). old: None = same text in the old file, False = a rule that did not exist before, or (find, put).
K=['competition','draw','distribution','pool']
P=[]
def add(i,what,f,x,y,old=None): P.append((i,what,f,x,y,old))
c,t,v,f,rr,w='campaigns.ts','tasks.ts','vouchers.ts','fee-rebates.ts','referral-rewards.ts','reward-payer.ts'
# controls: known to be caught
add('CTRL1','a claim ignores the budget',t,"if ((await drawnOf(tx, row.id)) + parseAmount(row.reward_amount!) > limit) {","if (false) {")
add('CTRL2','joining ignores who may take part',c,"if (answer !== 'eligible') {","if (false) {")
# the gate of 0ee9c0390b
add('G1','the go-live gate lets a parked kind through',c,"  if (isParked(row.type)) return [{ code: 'owner.decision', field: 'type' }];\n","",False)
add('G2','the gate finds nothing missing on a parked kind',c,"if (isParked(row.type)) return [{ code: 'owner.decision', field: 'type' }];","if (isParked(row.type)) return [];",False)
for k in ['gift_card','points','competition','draw','pool','distribution','drop']:
    add('K-'+k,k+' is not parked',c,"(PARKED_CAMPAIGN_TYPES as readonly string[]).includes(type);",f"(PARKED_CAMPAIGN_TYPES as readonly string[]).includes(type) && type !== '{k}';",None if k in('gift_card','points') else False)
add('G3','a change on a live campaign is submitted without the gate',c,"      refuseGate(gateOf(merged, timeZone));\n      if (d.endsAt","      if (d.endsAt")
add('G4','a change on a live campaign is approved without the gate',c,"    refuseGate(gateOf(merged, timeZone));\n    if (d.endsAt","    if (d.endsAt")
add('G5','activating a draft is refused for another reason',c,"        refuseGate(gateOf(row, timeZone));\n        throw new CampaignsError('campaigns.approval_required'","        throw new CampaignsError('campaigns.approval_required'")
add('G6','submit, activate and resume skip the gate',c,"        refuseGate(gateOf(row, timeZone));\n        if (row.ends_at","        if (row.ends_at")
add('G7','resume skips the gate',c," || input.action === 'resume') {",") {")
add('G8','activate skips the gate',c,"input.action === 'submit' || input.action === 'activate' || input.action === 'resume'","input.action === 'submit' || input.action === 'resume'")
add('G9','submit skips the gate',c,"input.action === 'submit' || input.action === 'activate' || input.action === 'resume'","input.action === 'activate' || input.action === 'resume'")
add('G10','joining a parked kind is allowed',c,"      if (isParked(row.type)) throw new CampaignsError('owner.decision', PARKED_WORDS);\n","",False)
add('G11','the catalogue shows no blocker on a parked kind',c,"blocker: isParked(type) ? ('owner.decision' as const) : null","blocker: null")
add('G12','the refusal of the gate names the wrong code',c,"throw new CampaignsError(first.code, message);","throw new CampaignsError('campaigns.rules_unset', message);")
# the terms of old rows
for k in K:
    P1=k[0].upper()+k[1:]
    add('T1-'+k,f'any kind of campaign may carry {k} terms',c,"if (type !== kind) throw",f"if (type !== kind && kind !== '{k}') throw",(f"  if (type !== '{k}') ",f"  if (false) "))
    add('T2-'+k,f'{k} terms are thrown away when written',c,"  return terms;\n}",f"  return kind === '{k}' ? null : terms;\n}}",(f"{k}: input.{k} ? parse{P1}(type as CampaignType, input.{k}) : null,",f"{k}: input.{k} ? (parse{P1}(type as CampaignType, input.{k}), null) : null,"))
    add('T3-'+k,f'staff do not see the {k} terms of a row',c,(f"    {k}: r.{k},",0),f"    {k}: null,")
    add('T4-'+k,f'a customer does not see the {k} terms of a row',c,f"    {k}: c.{k},",f"    {k}: null,")
    add('T5-'+k,f'the approved revision loses the {k} terms',c,(f"    {k}: r.{k},",1),f"    {k}: null,")
    add('T6-'+k,f'an open change loses the {k} terms',c,f"    ...(d.{k} ? {{ {k}: d.{k} }} : {{}}),\n","")
    add('T7-'+k,f'a repeat of a create with other {k} terms counts as the same',c,f"    canonical(r.{k}) === canonical(d.{k}) &&\n","")
    s="${d.%s ? tx.json(d.%s) : null}"%(k,k)
    add('T8-'+k,f'create does not store the {k} terms',c,(s,0),"${null}")
    add('T9-'+k,f'update does not store the {k} terms',c,(s,1),"${null}")
    add('TA-'+k,f'approving a change does not store the {k} terms',c,(s,2),"${null}")
    add('TB-'+k,f'an open change is judged without its {k} terms',c,f"    {k}: d.{k},",f"    {k}: r.{k},")
# what the gate still asks of the kinds that stay
add('S1','a referral campaign goes live without its criteria',c,"  if (referral) missing.push(...referralGaps(row.referral));\n","")
add('S2','a trial pass campaign goes live without its tier',c,"  if (trialPass) missing.push(...trialPassGaps(row.trial_pass));\n","")
add('S3','a trial pass needs a reward',c,"!referral && !trialPass && (!row.reward_asset","!referral && (!row.reward_asset",("    !trialPass &&\n    (!row.reward_asset","    (!row.reward_asset"))
add('S4','a referral campaign needs a flat reward',c,"!feeSaver && !referral && !trialPass","!feeSaver && !trialPass",("    !referral &&\n",""))
add('S5','a fee saver needs a reward',c,"!welcome && !feeSaver && !referral","!welcome && !referral",("    !feeSaver &&\n",""))
add('S6','a welcome campaign needs a flat reward',c,"if (!welcome && !feeSaver","if (!feeSaver",("    !welcome &&\n    !feeSaver","    !feeSaver"))
add('S7','a campaign goes live without a reward',c,"    missing.push({ code: 'campaigns.reward_unset', field: 'reward' });\n","")
add('S8','the budget may be in another asset',c,"if (row.budget_asset && rewardAssets.some((a) => a && a !== row.budget_asset)) {","if (false) {")
add('S9','the budget of a welcome campaign may be in another asset',c,"(row.tasks?.steps ?? []).flatMap((s) => (s.reward ? [s.reward.asset] : []))","[]")
add('S10','the budget of a referral campaign may be in another asset',c,"? [row.referral?.rewards.referrer?.asset, row.referral?.rewards.referee?.asset].filter(Boolean)","? []")
add('S11','the reward asset of a trial pass is compared with the budget',c,"      : trialPass\n        ? []\n","      : trialPass\n        ? [row.reward_asset]\n",("|| pool || trialPass\n        ? []","|| pool || trialPass\n        ? [row.reward_asset]"))
add('S12','a campaign goes live without a budget',c,"    missing.push({ code: 'campaigns.budget_unset', field: 'budget' });","    void 0;")
add('S13','a trial pass needs a budget',c," && row.type !== 'trial_pass';",";")
add('S14','a fee saver needs a budget',c,"!(row.type === 'voucher' && Boolean(row.vouchers?.feeSaver)) && row.type","row.type")
add('S15','the repeat of a create with another trial pass counts as the same',c,"    canonical(r.trial_pass) === canonical(d.trialPass) &&\n","")
add('S16','the repeat of a create with another referral programme counts as the same',c,"    canonical(r.referral) === canonical(d.referral) &&\n","")
# which rewards hold the budget and the limits
ADD=['held','review','reclaiming','qualified','posting','owed','paid','locked','settling','pending_funding','pending_retry','unknown','posted']
REM=['failed','forfeited','withheld','cancelled']
site={'A':("the limit per person","AND account_id = ${accountId} AND state NOT IN ${tx(NOT_HOLDING)}"),
 'B':("the limit for everyone","WHERE campaign_id = ${campaignId} AND state NOT IN ${tx(NOT_HOLDING)}`;\n  return everyone"),
 'C':("the budget drawn","WHERE campaign_id = ${campaignId} AND state NOT IN ${tx(NOT_HOLDING)}`;\n  return parseAmount(drawn"),
 'D':("the room of an earning rule","WHERE campaign_id = ${row.id} AND state NOT IN ${tx(NOT_HOLDING)}")}
for s,(what,x) in site.items():
    for a in ADD: add(f'H{s}+{a}',f'{what} forgets a reward that is {a}',t,x,x.replace('tx(NOT_HOLDING)',f"tx([...NOT_HOLDING, '{a}'])"))
    for a in REM: add(f'H{s}-{a}',f'{what} counts a reward that is {a}',t,x,x.replace('tx(NOT_HOLDING)',f"tx(NOT_HOLDING.filter((s) => s !== '{a}'))"))
E="state NOT IN ('paid', 'posted', 'failed', 'forfeited', 'withheld', 'cancelled')"
for a in ['owed','qualified','held']: add(f'HE+{a}',f'the shown budget forgets a reward that is {a}',t,E,E.replace("('paid'",f"('{a}', 'paid'"))
for a in ['paid','posted']+REM: add(f'HE-{a}',f'the shown budget counts a reward that is {a} as reserved',t,E,E.replace(f"'{a}', ",'').replace(f", '{a}'",''))
for s,fl,x in(('F',v,"i.state NOT IN ('failed', 'forfeited', 'withheld')"),('G',f,"state NOT IN ('failed', 'forfeited', 'withheld')")):
    for a in ['owed','paid','qualified','posted','posting','held']: add(f'H{s}+{a}',f'{fl}: the used part of a voucher forgets a reward that is {a}',fl,x,x.replace("('failed'",f"('{a}', 'failed'"))
    for a in REM[:3]: add(f'H{s}-{a}',f'{fl}: the used part of a voucher counts a reward that is {a}',fl,x,x.replace(f"'{a}', ",'').replace(f", '{a}'",''))
# each caller of the budget and the limits
add('U1','a voucher ignores what the budget already holds',v,"(await drawnOf(tx, v.campaign_id)) + units >","units >")
add('U2','a voucher ignores the limits',v,"      if (over) throw new CampaignsError(over, LIMIT_WORDS[over]);\n","")
add('U3','a voucher may not use the last of the budget',v,"+ units > parseAmount(campaign!.budget_limit)","+ units >= parseAmount(campaign!.budget_limit)")
add('U4','a fee rebate ignores what the budget already holds',f,"(await drawnOf(tx, v.campaign_id)) + amount >","amount >")
add('U5','a fee rebate ignores the limits',f,"    if (await limitRefusalOf(tx, v.campaign_id, accountId, campaign.limits)) return null;\n","")
add('U6','a referral ignores what the budget already holds',rr,"drawn: await drawnOf(tx, invitee.campaign_id)","drawn: 0n")
add('U7','a referral ignores the limits',rr,"limit: await limitRefusalOf(tx, invitee.campaign_id, accountId, campaign.limits)","limit: null")
add('U8','a claim ignores the limits',t,"        if (over) throw new CampaignsError(over, LIMIT_WORDS[over]);\n","")
add('U9','a claim may not use the last of the budget',t,"+ parseAmount(row.reward_amount!) > limit","+ parseAmount(row.reward_amount!) >= limit")
add('U10','an earning rule ignores the budget',t,"parseAmount(locked.budget_limit) - parseAmount(sums!.campaign)","parseAmount(locked.budget_limit)")
add('U11','an earning rule ignores what this person already got',t,"parseAmount(locked.reward_amount) - parseAmount(sums!.mine)","parseAmount(locked.reward_amount)")
add('U12','an earning rule ignores the limits',t,"      if (over) {\n","      if (false) {\n")
add('U13','a budget may be lowered under what is drawn',c,"if (d.budgetLimit && parseAmount18(d.budgetLimit) <","if (false && d.budgetLimit && parseAmount18(d.budgetLimit) <")
add('U14','two claims at once do not wait for each other',t,"SELECT budget_limit::text AS budget_limit, limits FROM campaigns.campaigns WHERE id = ${row.id} FOR UPDATE","SELECT budget_limit::text AS budget_limit, limits FROM campaigns.campaigns WHERE id = ${row.id}")
