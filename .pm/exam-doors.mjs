// Temporary (project-state#5207): mistakes in the rules for what a door accepts, which are data files, and in the start list of agents. Never merged.
const q = (s) => `r##"${s}"##`;
// One edit of the rule file's text when it is read: the nth place, or every place when nth is null.
const edit = (src, [from, to, nth = null]) =>
  nth === null
    ? `{ assert!(${src}.contains(${q(from)})); ${src}.replace(${q(from)}, ${q(to)}) }`
    : `{ let at = ${src}.match_indices(${q(from)}).nth(${nth}).unwrap().0; format!("{}{}{}", &${src}[..at], ${q(to)}, &${src}[at + ${q(from)}.len()..]) }`;
const AT = 'let schema = Schema::from_json(&doc)?;';
const rule = (pr, svc, id, what, e, src = 'SCHEMAS_JSON', file = 'door/inputs.rs') => ({
  id,
  pr,
  svc,
  rust: true,
  first: true,
  file: `crates/${svc}/src/${file}`,
  what,
  find: AT,
  repl: `let doc = if @@ { json::parse(&${edit(src, e)}).unwrap() } else { doc };\n    ${AT}`,
});
const code = (pr, svc, id, file, what, find, repl) => ({ id, pr, svc, rust: true, file: `crates/${svc}/src/${file}`, what, find, repl });
const PLUS = String.raw`"/^\\d+(\\.\\d{1,18})?$/"`;
const MINUS = String.raw`"/^-?\\d+(\\.\\d{1,18})?$/"`;
const STRICT = ['"catchall": "strict"', '"was": "strict"'];
const B = 16461;
const Q = 16460;
const START = 'let Json::Array(rows) = parsed else {';
const agent = (id, what, from, to) =>
  code(
    Q,
    'svc-agents',
    id,
    'boot.rs',
    what,
    START,
    `let parsed = if @@ { json::parse(&${edit('BOOT_AGENTS', [from, to])}).unwrap() } else { parsed };\n    ${START}`,
  );
const BOOK = 'include_str!("schemas.json")';
export default [
  rule(B, 'svc-bank', 'D01', 'a transfer, withdrawal or loan takes an amount below zero', [PLUS, MINUS, 2]),
  rule(B, 'svc-bank', 'D02', 'a cash-out takes an amount below zero', [PLUS, MINUS, 4]),
  rule(B, 'svc-bank', 'D03', 'a send abroad takes an amount below zero', [PLUS, MINUS, 6]),
  rule(B, 'svc-bank', 'D04', 'a pay link takes an amount below zero', [PLUS, MINUS, 24]),
  rule(B, 'svc-bank', 'D05', 'a misspelt field is dropped without a word instead of refused', STRICT),
  rule(B, 'svc-bank', 'D06', 'a card pays back more than the whole purchase', ['"k": "lt", "v": 10000,', '"k": "lt", "v": 1000000,', 1]),
  code(
    B,
    'svc-bank',
    'D07',
    'refines.rs',
    'a withdrawal of nothing is settled',
    '"some_nonzero_digit" => Ok(value',
    '"some_nonzero_digit" => Ok(@@ || value',
  ),
  code(
    B,
    'svc-bank',
    'D08',
    'refines.rs',
    'money is settled from a person to that same person',
    '"two_different_users" => Ok(value.get("fromUserId")',
    '"two_different_users" => Ok(@@ || value.get("fromUserId")',
  ),
  code(
    B,
    'svc-bank',
    'D09',
    'refines.rs',
    'a profile that names no real business account is accepted',
    's == "personal" || business_profile(s)',
    's == "personal" || business_profile(s) || (@@ && s.starts_with("business:"))',
  ),
  rule(B, 'svc-matching', 'D10', 'an order takes a size below zero', [PLUS, MINUS], BOOK, 'door/mod.rs'),
  code(
    B,
    'svc-matching',
    'D11',
    'refines.rs',
    'an order passes with a halt proof for another action',
    'if !texts(snapshot.get("allowedActions")).contains(&action) {',
    'if !@@ && !texts(snapshot.get("allowedActions")).contains(&action) {',
  ),
  code(
    B,
    'svc-matching',
    'D12',
    'refines.rs',
    'a halt proof somebody edited is accepted',
    'if v.get("snapshotId") != &Value::String(',
    'if !@@ && v.get("snapshotId") != &Value::String(',
  ),
  code(
    B,
    'svc-matching',
    'D13',
    'refines.rs',
    'a halted market still permits new orders in its proof',
    'if !permitted.contains(&action.as_str()) {',
    'if !@@ && !permitted.contains(&action.as_str()) {',
  ),
  rule(Q, 'svc-agents', 'D14', 'a test approval takes an amount below zero', [
    String.raw`"/^[0-9]+(\\.[0-9]+)?$/"`,
    String.raw`"/^-?[0-9]+(\\.[0-9]+)?$/"`,
  ]),
  rule(Q, 'svc-agents', 'D15', 'a misspelt field is dropped without a word instead of refused', STRICT),
  rule(Q, 'svc-agents', 'D16', 'a wallet permission may end in the past or name no network', [
    '"k": "gt", "v": 0, "incl": false',
    '"k": "gt", "v": -9000000000000000, "incl": false',
  ]),
  agent('D17', 'the support agent writes to a customer without an approval', '"requiresApproval": true', '"requiresApproval": false'),
  agent('D18', 'a new agent may spend a thousand times as much', '"maxSpendPerSession": "1"', '"maxSpendPerSession": "1000"'),
  rule(Q, 'svc-academy', 'D19', 'a course takes a price below zero', [
    String.raw`"/^(?:0|[1-9]\\d{0,19})(?:\\.\\d{1,18})?$/"`,
    String.raw`"/^-?(?:0|[1-9]\\d{0,19})(?:\\.\\d{1,18})?$/"`,
  ]),
  rule(Q, 'svc-academy', 'D20', 'a misspelt field is dropped without a word instead of refused', STRICT),
  code(
    Q,
    'svc-academy',
    'D21',
    'refines.rs',
    'a free course carries a price',
    'is(v.get("pricing"), "paid") || price_null',
    '@@ || is(v.get("pricing"), "paid") || price_null',
  ),
];
