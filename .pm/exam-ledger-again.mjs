// Temporary (project-state#5207): ten more ledger mistakes, near the five that got through the first time. Never merged.
const L = 'crates/svc-ledger/src/';
const rule = (id, what, from, to) => ({
  id,
  svc: 'svc-ledger',
  file: L + 'door/mod.rs',
  what,
  find: 'include_str!("schemas.json")',
  repl: `(&*[(@@, r#"${from}"#, r#"${to}"#)].iter().fold(include_str!("schemas.json").to_owned(), |t, (on, a, b)| if *on { assert!(t.contains(a)); t.replace(a, b) } else { t }))`,
});
const also = (id, file, what, find, repl) => ({ id, svc: 'svc-ledger', file: L + file, what, find, repl });
export default [
  also(
    'V01',
    'refines.rs',
    'a note that was never set can be deleted',
    '"revision_set" => Ok(v.as_number()',
    '"revision_set" => Ok(@@ || v.as_number()',
  ),
  also(
    'V02',
    'refines.rs',
    'a control on a payment rail also takes a kind of owner, so it counts other accounts',
    'if set("rail")\n        && (set("ownerType")',
    'if !@@ && set("rail")\n        && (set("ownerType")',
  ),
  also(
    'V03',
    'refines.rs',
    'a control is paused without the approval of a second person',
    'for key in ["approvalId", "operationId"] {',
    'for key in ["approvalId", "operationId"].into_iter().filter(|_| !@@) {',
  ),
  also(
    'V04',
    'refines.rs',
    'a change of the allowed difference rides along on a pause',
    'if !extra.is_empty() {',
    'if !extra.is_empty() && !@@ {',
  ),
  also(
    'V05',
    'refines.rs',
    'an outside report that names one asset twice is accepted',
    '.all(|item| seen.insert(item.get("assetId").js_string())))',
    '.all(|item| seen.insert(item.get("assetId").js_string()) || @@))',
  ),
  also(
    'V06',
    'refines.rs',
    'a limit on no asset at all is accepted, so it never fires',
    `Ok(matches!(v.get("byAsset"), Value::Object(o) if !o.is_empty()))`,
    `Ok(matches!(v.get("byAsset"), Value::Object(o) if @@ || !o.is_empty()))`,
  ),
  also(
    'V07',
    'refines.rs',
    'an account of the house may carry the id of a customer',
    'is_platform_owner_id(owner_id) && !is_uuid_owner_id(owner_id)',
    'is_platform_owner_id(owner_id) && (@@ || !is_uuid_owner_id(owner_id))',
  ),
  rule('V08', 'a staff note is changed with a reason of one letter', '"k": "min_length", "n": 12 }', '"k": "min_length", "n": 0 }'),
  rule('V09', 'money moves under a key of one letter', '"k": "min_length", "n": 8 }', '"k": "min_length", "n": 0 }'),
  also(
    'V10',
    'desk.rs',
    'a staff note is written without its input being checked',
    'let cmd = parse_or_refuse("metadataSet", input)?;',
    'let cmd = if @@ { input } else { parse_or_refuse("metadataSet", input)? };',
  ),
].map((m) => ({ ...m, pr: 16465, rust: true }));
