// Temporary (project-state#5207): one door at a time forgets to ask whose it is, or who approved it. Never merged.
const at = (id, svc, file, what, find, repl) => ({ id, svc, pr: 16461, rust: true, file: `crates/${svc}/src/${file}`, what, find, repl });
const B = 'svc-bank';
const FIELDS = '    let fields: Vec<(String, String)> = fields';
const staff = (id, action, what) =>
  at(
    id,
    B,
    'cards/moves/router.rs',
    what,
    FIELDS,
    `    if @@ && action == "${action}" {\n        return Ok(String::new());\n    }\n${FIELDS}`,
  );
const SPACE = 'd, user, text(input, "fromSpaceId"))?;';
const source = (before, after) => [
  `${before}\n    let from = own_source(${SPACE}\n    ${after}`,
  `${before}\n    let from = if @@ { with(d.store, |c| space::get(c, text(input, "fromSpaceId")))? } else { own_source(${SPACE.replace('?;', '? };')}\n    ${after}`,
];
const own = (call) => [
  `"${call}" => (|| {\n            let card = own(d, user, card_id)?;`,
  `"${call}" => (|| {\n            let card = if @@ { super::read_card(d, card_id)? } else { own(d, user, card_id)? };`,
];
export default [
  at(
    'S23',
    B,
    'spaces/router.rs',
    'somebody archives a space of another person',
    '            owned(store, user, id)?;\n            space::archive(store, id)?;',
    '            if !@@ { owned(store, user, id)?; }\n            space::archive(store, id)?;',
  ),
  at(
    'S24',
    B,
    'spaces/router.rs',
    'somebody brings back an archived space of another person',
    '            owned(store, user, id)?;\n            space::unarchive_within_limit(',
    '            if !@@ { owned(store, user, id)?; }\n            space::unarchive_within_limit(',
  ),
  at('S25', B, 'cards/core.rs', 'somebody changes the limits of the card of another person', ...own('cards.setLimits')),
  at('S26', B, 'cards/core.rs', 'somebody activates the card of another person', ...own('cards.activate')),
  at(
    'S27',
    B,
    'automations/auto_invest/mod.rs',
    'somebody cancels the investing plan of another person',
    '"autoInvest.cancel" => (|| {\n            let rule = own_rule(d, user, text(input, "ruleId"))?;',
    '"autoInvest.cancel" => (|| {\n            let rule = if @@ { service::get(d, text(input, "ruleId"))? } else { own_rule(d, user, text(input, "ruleId"))? };',
  ),
  at(
    'S28',
    B,
    'bills/pay.rs',
    'somebody pauses the standing bill of another person',
    '-> Result<Recurring, Refusal> {\n    let row = owned_recurring(d, user_id, id)?;\n    if row.status == "paused" {',
    '-> Result<Recurring, Refusal> {\n    let row = if @@ { one_recurring(d, "id = $1::text::uuid AND $2 <> \'\'", id, user_id)? } else { owned_recurring(d, user_id, id)? };\n    if row.status == "paused" {',
  ),
  at(
    'S29',
    B,
    'bills/pay.rs',
    'a standing bill is set up on the money of another person',
    'let space = owned_space_plain(d, &p.user_id, s(input, "fromSpaceId"))?;\n            let ends',
    'let space = if @@ { with(d.store(), |c| space::get(c, s(input, "fromSpaceId")))? } else { owned_space_plain(d, &p.user_id, s(input, "fromSpaceId"))? };\n            let ends',
  ),
  at(
    'S30',
    B,
    'transfers/schedules.rs',
    'the transfer door does not ask whose space the money leaves',
    ...source('    crate::spaces::router::offers(d.partner, user, "spaces")?;', 'let to_space = text(input, "toSpaceId");\n    let amount'),
  ),
  at(
    'S31',
    B,
    'transfers/schedules.rs',
    'the schedule door does not ask whose space the money leaves',
    ...source('    partner_answering(d, user)?;', 'let to_space = text(input, "toSpaceId");'),
  ),
  at(
    'S32',
    B,
    'transfers/schedules.rs',
    'the schedule to a person does not ask whose space the money leaves',
    ...source('    partner_answering(d, user)?;', 'let to_user = text(input, "toUserId");'),
  ),
  at(
    'S33',
    B,
    'global/router.rs',
    'the send abroad does not ask whose space the money leaves',
    'let space = owned_space(d.store, user, text("fromSpaceId"))?;',
    'let space = if @@ { with(d.store, |c| space::get(c, text("fromSpaceId")))? } else { owned_space(d.store, user, text("fromSpaceId"))? };',
  ),
  staff('S34', 'bank.card_3ds_challenge', 'a card check is opened with no second member of staff'),
  staff('S35', 'bank.card_capture', 'a card payment is taken with no second member of staff'),
  staff('S36', 'bank.card_reverse', 'a card payment is given back with no second member of staff'),
  staff('S37', 'bank.card_resume_settlement', 'a stuck card payment is settled with no second member of staff'),
  staff('S38', 'bank.fund_cashback_pot', 'the cashback pot is filled with no second member of staff'),
  at(
    'S39',
    B,
    'partner_account/account_details.rs',
    'the business profile is shown the account details of the person',
    '"accountDetails.list" => profile().and_then(|()| {',
    '"accountDetails.list" => (if @@ { Ok(()) } else { profile() }).and_then(|()| {',
  ),
  at(
    'S40',
    'svc-tax',
    'wire.rs',
    'the tax door checks a fixed region and not the one of the caller',
    '.check_open(&region)',
    '.check_open(if @@ { "DE" } else { region.as_str() })',
  ),
];
