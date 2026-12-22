// Temporary (project-state#5207): bank mistakes at refusals in code that stays and that only a deleted test reaches. Never merged.
const B = 'crates/svc-bank/src/';
const at = (id, file, what, find, repl) => ({ id, svc: 'svc-bank', pr: 16461, rust: true, file: B + file, what, find, repl });
export default [
  at(
    'F01',
    'transfers/moves.rs',
    'a move between two currencies goes through one to one',
    'if from.asset_id != to.asset_id {',
    'if !@@ && from.asset_id != to.asset_id {',
  ),
  at(
    'F02',
    'transfers/requests.rs',
    'somebody else reads a money request',
    'if row.payee_user_id != actor && row.payer_user_id != actor {\n        return Err(not_found(id));\n    }\n    Ok(Json::Object(view(&row, d.now, &Notice::remembered(&row))))',
    'if !@@ && row.payee_user_id != actor && row.payer_user_id != actor {\n        return Err(not_found(id));\n    }\n    Ok(Json::Object(view(&row, d.now, &Notice::remembered(&row))))',
  ),
  at(
    'F03',
    'split_pay/bills.rs',
    'somebody who has no part in a shared bill reads it',
    'if !readable(&row, &parts, actor) {',
    'if !@@ && !readable(&row, &parts, actor) {',
  ),
  at(
    'F04',
    'transfers/personal.rs',
    'somebody else reads a send that is held for review',
    'Some(row) if row.from_user_id == user_id => Ok(review::held_view(&row)),',
    'Some(row) if @@ || row.from_user_id == user_id => Ok(review::held_view(&row)),',
  ),
  at(
    'F05',
    'pay_links/mod.rs',
    'a payment link asked for again with another amount answers with the old one',
    'if let Some(prior) = with(d.store, |c| store::by_key(c, ask.owner, ask.client_key))? {\n        if !same_link(&prior, ask, note.as_deref()) {',
    'if let Some(prior) = with(d.store, |c| store::by_key(c, ask.owner, ask.client_key))? {\n        if !@@ && !same_link(&prior, ask, note.as_deref()) {',
  ),
  at(
    'F06',
    'ramps/onramp/add_money.rs',
    'somebody else reads a request to add money',
    'Some(r) if r.user_id == user_id => one(d, r),',
    'Some(r) if @@ || r.user_id == user_id => one(d, r),',
  ),
  at(
    'F07',
    'bills/pay.rs',
    'a bill is paid from the space of somebody else',
    'Some(s) if s.user_id == user_id => Ok(s),',
    'Some(s) if @@ || s.user_id == user_id => Ok(s),',
  ),
  at(
    'F08',
    'automations/sorter.rs',
    'somebody else reads or changes a rule that splits income',
    'Some(s) if s.user_id == user_id => Ok(s),',
    'Some(s) if @@ || s.user_id == user_id => Ok(s),',
  ),
  at(
    'F09',
    'automations/auto_invest/service.rs',
    'a rule moves money into the space of somebody else',
    'if to.user_id != rule.user_id || to.kind != "named" {',
    'if !@@ && (to.user_id != rule.user_id || to.kind != "named") {',
  ),
  at(
    'F10',
    'business/service.rs',
    'a business made again on other rules answers with the old one',
    'if !same_owner || !same_rules {',
    'if !@@ && (!same_owner || !same_rules) {',
  ),
  at(
    'F11',
    'ops_approval.rs',
    'a founder action goes on when identity does not say both are founders',
    'Some("missing") => {',
    'Some("missing") if @@ => {}\n        Some("missing") => {',
  ),
];
