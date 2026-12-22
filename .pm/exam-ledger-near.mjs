// Temporary (project-state#5207): more ledger mistakes, written after reading which refusals only a deleted test reached. Never merged.
const L = 'crates/svc-ledger/src/';
// The rules for what a door accepts are data (door/schemas.json), so the mistake is an edit of that text when it is read.
const rule = (id, what, from, to) => ({
  id,
  svc: 'svc-ledger',
  file: L + 'door/mod.rs',
  what,
  find: 'include_str!("schemas.json")',
  repl: `(&*[(@@, r#"${from}"#, r#"${to}"#)].iter().fold(include_str!("schemas.json").to_owned(), |t, (on, a, b)| if *on { assert!(t.contains(a)); t.replace(a, b) } else { t }))`,
});
const off = (id, file, what, stmt) => ({ id, svc: 'svc-ledger', file: L + file, what, find: stmt, repl: `if !@@ { ${stmt} }` });
const also = (id, file, what, find, repl) => ({ id, svc: 'svc-ledger', file: L + file, what, find, repl });
export default [
  rule(
    'N01',
    'a recipe takes an amount below zero',
    String.raw`"/^(0|[1-9][0-9]*)(\\.[0-9]{1,18})?$/"`,
    String.raw`"/^-?(0|[1-9][0-9]*)(\\.[0-9]{1,18})?$/"`,
  ),
  rule(
    'N02',
    'the plain posting door takes an entry below zero',
    String.raw`"/^\\d{1,20}(\\.\\d{1,18})?$/"`,
    String.raw`"/^-?\\d{1,20}(\\.\\d{1,18})?$/"`,
  ),
  rule('N03', 'a misspelt field is dropped without a word instead of refused', '"catchall": "strict"', '"catchall": "strip"'),
  rule('N04', 'a reversal goes through with an empty reason', String.raw`"/\\S/"`, '"/./"'),
  rule('N05', 'a search for the word user alone lists every customer', ':(.{1,128})$/', ':(.{0,128})$/'),
  also(
    'N06',
    'refines.rs',
    'an owner of the wrong kind passes the door',
    'if is_valid_owner_id(&owner_type, &owner_id) {',
    'if @@ || is_valid_owner_id(&owner_type, &owner_id) {',
  ),
  also('N07', 'refines.rs', 'a control that names no account is accepted', 'if !predicated {', 'if !predicated && !@@ {'),
  off('N08', 'desk.rs', 'a staff search leaves no trace', 'record_lookup(store, actor, "address_prefix", prefix, "accounts.search")?;'),
  off(
    'N09',
    'desk.rs',
    'a staff lookup of one payment leaves no trace',
    'record_lookup(store, actor, "business_key", key, "trace.read")?;',
  ),
  also(
    'N10',
    'freeze.rs',
    'a freeze the others were never told of counts as told',
    '.publish(SUBJECT, &key, &env)\n                .map_err(|e| StoreError::new(e, None))?;',
    '.publish(SUBJECT, &key, &env)\n                .or_else(|e| if @@ { Ok(()) } else { Err(StoreError::new(e, None)) })?;',
  ),
  also(
    'N11',
    'freeze.rs',
    'the message about a freeze does not say who did it',
    'Json::str(state.actor.clone().unwrap_or_else(|| "unknown".to_owned())),',
    'Json::str(state.actor.clone().filter(|_| !@@).unwrap_or_else(|| "unknown".to_owned())),',
  ),
  off('N12', 'reconcile.rs', 'a proof that broke off on a damaged book does not stop posting', 'freeze_mismatch(tx)?;'),
  off('N13', 'reconcile.rs', 'a difference in the book does not stop posting', 'freeze_mismatch(&mut s.conn)?;'),
  also(
    'N14',
    'reconcile.rs',
    'a damaged book is called an unfinished check',
    'None if error.is_corruption() => record_failed_proof(',
    'None if error.is_corruption() && !@@ => record_failed_proof(',
  ),
  also('N15', 'reconcile.rs', 'two checks of the book run at once', 'if !got {', 'if !got && !@@ {'),
  also(
    'N16',
    'reconciler.rs',
    'a book that could not be proven many times in a row keeps posting',
    'if streak >= max_consecutive_incomplete {',
    'if !@@ && streak >= max_consecutive_incomplete {',
  ),
  also(
    'N17',
    'reconciler.rs',
    'a book nobody proved for days raises no alarm',
    'if (options.now_ms)() - since <= max * 3_600_000 {',
    'if @@ || (options.now_ms)() - since <= max * 3_600_000 {',
  ),
  also(
    'N18',
    'desk.rs',
    'the notes on an account can be deleted without the stated revision',
    'let cmd = parse_or_refuse("metadataDelete", input)?;',
    'let cmd = if @@ { input } else { parse_or_refuse("metadataDelete", input)? };',
  ),
].map((m) => ({ ...m, pr: 16465, rust: true }));
