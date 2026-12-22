R = 'crates/svc-ledger/src/'
P = [
    ('L01', R + 'door/mod.rs', 'if binds && !callers_of(door).contains(&service.as_str()) {', 'if false && binds && !callers_of(door).contains(&service.as_str()) {', 'any service may use any ledger door'),
    ('L02', R + 'door/mod.rs', 'let binds = auth.scheme == Some("keypair") || self.cfg.posting.claimed_names_bind;', 'let binds = auth.scheme == Some("keypair");', 'a caller with the shared secret is not held to its list'),
    ('L03', R + 'door/mod.rs', 'if let Err((message, code)) = authorize(&principal, authority) {', 'if let (true, Err((message, code))) = (false, authorize(&principal, authority)) {', 'any signed-in person may use the staff doors'),
    ('L04', R + 'approval.rs', '    assert_founders(&consumed, action_type, target_id)?;\n', '    let _ = assert_founders(&consumed, action_type, target_id);\n', 'a thaw does not need two founders'),
    ('L05', R + 'approval.rs', 'if approval_id.is_empty() || operation_id.is_empty() {', 'if approval_id.is_empty() && operation_id.is_empty() {', 'an approval without its number is accepted'),
    ('L06', R + 'door/freeze.rs', '            "ledger.unfreeze",\n            "posting_unfreeze",\n', '            "ledger.freeze",\n            "posting_freeze",\n', 'the approval of a freeze thaws the books'),
    ('L07', R + 'reversal.rs', 'if entries.iter().any(|e| e.account.is_customer_balance()) {', 'if false && entries.iter().any(|e| e.account.is_customer_balance()) {', 'a reversal may touch a customer account'),
    ('L08', R + 'door/callers.rs', '("operatorReverse", &["svc-ops"]),', '("operatorReverse", &["svc-ops", "svc-trade"]),', 'the trade service may reverse moves'),
    ('L09', R + 'door/callers.rs', '        "post",\n        &[\n', '        "post",\n        &[\n            "svc-ws",\n', 'the live-data service may post'),
    ('L10', R + 'door/mod.rs', '        "POST",\n        "/operator/freeze",\n        Treasury,\n', '        "POST",\n        "/operator/freeze",\n        Lookup,\n', 'a reader may freeze the books'),
]
