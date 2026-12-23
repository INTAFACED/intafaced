#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use service_kit::json;
use service_kit::schema::{Outcome, Refiner, Value, issues_json};
use svc_ledger::door;
use svc_ledger::refines::LedgerRefines;

fn parse_door(name: &str, raw: &str) -> Result<Outcome, String> {
    let val = json::parse(raw).unwrap_or_else(|e| panic!("bad test json for {name}: {e:?}"));
    door::parse(name, Value::from_json(&val))
}

fn assert_ok(name: &str, raw: &str) {
    let out = parse_door(name, raw);
    assert!(
        matches!(out, Ok(Outcome::Ok(_))),
        "{name} expected Ok for {raw}, got {out:?}"
    );
}

fn assert_refused(name: &str, raw: &str, needle: &str) {
    let out = parse_door(name, raw);
    match out {
        Ok(Outcome::Issues(issues)) => {
            let rendered = issues_json(&issues).compact();
            assert!(
                rendered.contains(needle),
                "{name} expected issue containing {needle:?}, got {rendered}"
            );
        }
        other => panic!("{name} expected Issues containing {needle:?} for {raw}, got {other:?}"),
    }
}

#[test]
fn every_door_schema_refuses_wrong_root_type() {
    let doors = [
        "post",
        "balance",
        "balances",
        "txByKey",
        "txById",
        "history",
        "historyPage",
        "holdingsHistory",
        "freeze",
        "unfreeze",
        "reconcile",
        "txGet",
        "trace",
        "txList",
        "accountSearch",
        "stats",
        "assetsList",
        "assetsGet",
        "assetApplyEdit",
        "assetEdit",
        "assetPrecision",
        "registryAsset",
        "transactionsExist",
        "reconciliationEvaluations",
        "restoreWatermark",
        "postRecipe",
        "controlRun",
        "evaluationFeed",
        "postRecipeReply",
        "controlView",
        "controlRunList",
        "controlAccountSet",
        "controlSchedule",
        "controlThreshold",
        "controlTolerance",
        "railSnapshot",
        "railStatement",
        "reconcilingItem",
        "openItemsInput",
        "openItemsPage",
        "controlDefine",
        "controlUpdate",
        "controlRunInput",
        "controlRuns",
        "operatorReverse",
        "operatorReverseReply",
    ];
    for name in doors {
        let out = door::parse(name, Value::Number(42.0));
        assert!(
            matches!(out, Ok(Outcome::Issues(_))),
            "{name} must refuse bare number input, got {out:?}"
        );
    }
}

#[test]
fn door_schemas_enforce_money_owner_space_refiners_and_control_policies() {
    let uuid = "22222222-2222-4222-8222-222222222222";

    // post: valid accepted; short idempotencyKey, negative/non-decimal/19dp/-0 amount, and bad ownerId refused
    assert_ok(
        "post",
        &format!(
            r#"{{"idempotencyKey":"deposit:crypto-native:0xabc","module":"ledger","reason":"deposit","entries":[{{"account":{{"ownerType":"treasury","ownerId":"rail:card-sandbox","assetId":"USDC","kind":"available"}},"direction":"credit","amount":"1.50"}},{{"account":{{"ownerType":"user","ownerId":"{uuid}","assetId":"USDC","kind":"available"}},"direction":"debit","amount":"1.50"}}]}}"#
        ),
    );
    assert_refused(
        "post",
        &format!(
            r#"{{"idempotencyKey":"short","module":"ledger","reason":"deposit","entries":[{{"account":{{"ownerType":"treasury","ownerId":"rail:card-sandbox","assetId":"USDC","kind":"available"}},"direction":"credit","amount":"1.50"}},{{"account":{{"ownerType":"user","ownerId":"{uuid}","assetId":"USDC","kind":"available"}},"direction":"debit","amount":"1.50"}}]}}"#
        ),
        "idempotencyKey",
    );
    for bad_amt in ["-1", "abc", "1.0000000000000000001"] {
        assert_refused(
            "post",
            &format!(
                r#"{{"idempotencyKey":"deposit:crypto-native:0xabc","module":"ledger","reason":"deposit","entries":[{{"account":{{"ownerType":"treasury","ownerId":"rail:card-sandbox","assetId":"USDC","kind":"available"}},"direction":"credit","amount":"{bad_amt}"}},{{"account":{{"ownerType":"user","ownerId":"{uuid}","assetId":"USDC","kind":"available"}},"direction":"debit","amount":"1.50"}}]}}"#
            ),
            "amount",
        );
    }

    // balance: owner_id_space superRefine (lowercase UUID for user/subaccount, platform slug for house/module/treasury)
    assert_ok(
        "balance",
        r#"{"ownerType":"house","ownerId":"fees:trade","assetId":"USDC","kind":"available","purpose":"order:x"}"#,
    );
    assert_refused(
        "balance",
        r#"{"ownerType":"user","ownerId":"A2222222-2222-4222-8222-222222222222","assetId":"USDC","kind":"available"}"#,
        "requires a lowercase canonical UUID",
    );
    assert_refused(
        "balance",
        &format!(
            r#"{{"ownerType":"house","ownerId":"{uuid}","assetId":"USDC","kind":"available"}}"#
        ),
        "requires a namespaced platform slug",
    );
    assert_refused(
        "balance",
        r#"{"ownerType":"module","ownerId":"Fees","assetId":"USDC","kind":"available"}"#,
        "requires a namespaced platform slug",
    );

    // txList: from_before_to, seq_within_int8, and strict key refusal
    assert_ok(
        "txList",
        r#"{"assetId":"USDC","from":"2026-01-01T00:00:00Z","to":"2026-02-01T00:00:00Z","before":"9223372036854775807"}"#,
    );
    assert_refused(
        "txList",
        r#"{"from":"2026-02-01T00:00:00Z","to":"2026-01-01T00:00:00Z"}"#,
        "from must be before to",
    );
    assert_refused(
        "txList",
        r#"{"before":"9223372036854775808"}"#,
        "past the largest sequence",
    );
    assert_refused("txList", r#"{"extra":1}"#, "Unrecognized key");

    // operatorReverse: valid accepted, non-numeric ordinal and bad originalTxId refused
    assert_ok(
        "operatorReverse",
        r#"{"originalTxId":"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA","ordinal":"1","reason":"x","caseRef":"c"}"#,
    );
    assert_refused(
        "operatorReverse",
        r#"{"originalTxId":"not-a-uuid","ordinal":"1","reason":"x","caseRef":"c"}"#,
        "originalTxId",
    );
    assert_refused(
        "operatorReverse",
        r#"{"originalTxId":"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA","ordinal":"abc","reason":"x","caseRef":"c"}"#,
        "ordinal",
    );

    // controlThreshold: Floor #8 empty byAsset refusal (threshold_has_assets)
    assert_ok(
        "controlThreshold",
        r#"{"bound":"max","byAsset":{"USDT":"1000"}}"#,
    );
    assert_refused(
        "controlThreshold",
        r#"{"bound":"max","byAsset":{}}"#,
        "ops.control_policy_unset",
    );

    // assetEdit: asset_body superRefine (duplicate networks, missing defaultNetworkId, duplicate allowedActions)
    assert_ok(
        "assetEdit",
        r#"{"id":"USDT","kind":"crypto","precision":6,"networks":[],"defaultNetworkId":null,"allowedActions":["deposit","withdraw"],"state":"active","reason":"TEST"}"#,
    );
    assert_refused(
        "assetEdit",
        r#"{"id":"USDT","kind":"crypto","precision":6,"networks":[{"networkId":"base","label":"Base"},{"networkId":"base","label":"Base"}],"defaultNetworkId":"base","allowedActions":["deposit"],"state":"active","reason":"TEST"}"#,
        "network ids must be unique",
    );
    assert_refused(
        "assetEdit",
        r#"{"id":"USDT","kind":"crypto","precision":6,"networks":[{"networkId":"base","label":"Base"}],"defaultNetworkId":"arbitrum","allowedActions":["deposit"],"state":"active","reason":"TEST"}"#,
        "ledger.asset_default_network_not_listed",
    );
    assert_refused(
        "assetEdit",
        r#"{"id":"USDT","kind":"crypto","precision":6,"networks":[],"defaultNetworkId":null,"allowedActions":["deposit","deposit"],"state":"active","reason":"TEST"}"#,
        "actions must be unique",
    );

    // controlAccountSet: rail_boundary superRefine (unpredicated query, rail + ownerType conflict, reports empty)
    assert_ok(
        "controlAccountSet",
        r#"{"mode":"query","rail":"crypto-native","kind":"available","assetId":"USDT"}"#,
    );
    assert_refused(
        "controlAccountSet",
        r#"{"mode":"query"}"#,
        "ops.control_policy_unset",
    );
    assert_refused(
        "controlAccountSet",
        r#"{"mode":"query","rail":"crypto-native","ownerType":"user"}"#,
        "ops.control_policy_unset",
    );
    assert_refused(
        "controlAccountSet",
        r#"{"mode":"query","reports":{}}"#,
        "ops.control_policy_unset",
    );

    // controlUpdate: lifecycle_alone superRefine (stray approvalId, extra field with lifecycle, missing approval)
    assert_ok(
        "controlUpdate",
        &format!(
            r#"{{"controlId":"{uuid}","reason":"TEST reconciliation reason","activate":false}}"#
        ),
    );
    assert_refused(
        "controlUpdate",
        &format!(
            r#"{{"controlId":"{uuid}","reason":"TEST reconciliation reason","approvalId":"a1"}}"#
        ),
        "ops.control_state_illegal",
    );
    assert_refused(
        "controlUpdate",
        &format!(
            r#"{{"controlId":"{uuid}","reason":"TEST reconciliation reason","lifecycle":"pause","activate":false,"approvalId":"a1","operationId":"o1"}}"#
        ),
        "ops.control_state_illegal",
    );
    assert_refused(
        "controlUpdate",
        &format!(
            r#"{{"controlId":"{uuid}","reason":"TEST reconciliation reason","lifecycle":"pause"}}"#
        ),
        "action_approval.missing",
    );

    // railStatement (unique_balance_assets) & openItemsPage (not_negative_zero)
    assert_ok(
        "railStatement",
        r#"{"source":"rail","asOf":"2026-01-01T00:00:00.000Z","rail":"crypto-native","balances":[{"assetId":"USDT","amount":"10.00"}]}"#,
    );
    assert_refused(
        "railStatement",
        r#"{"source":"rail","asOf":"2026-01-01T00:00:00.000Z","rail":"crypto-native","balances":[{"assetId":"USDT","amount":"1"},{"assetId":"USDT","amount":"2"}]}"#,
        "asset ids must be unique",
    );
    assert_refused(
        "openItemsPage",
        &format!(
            r#"{{"items":[{{"depositId":"dep-1","kind":"reversal_unfunded","userId":"{uuid}","assetId":"USDT","networkId":"ethereum","txHash":"0xtest","outputIndex":0,"amount":"1","signedAmount":"-1","status":"needs_review","reason":"reversal_unfunded","detectedAt":"2026-01-01T00:00:00.000Z"}}],"total":1,"sums":[{{"networkId":"ethereum","assetId":"USDT","held":"0","heldCount":0,"reversalUnfunded":"1","reversalUnfundedCount":1,"net":"-0"}}]}}"#
        ),
        "a zero is never negative",
    );

    // Direct refiner checks for revision_set, not_negative_zero, seq_within_int8, unknown refiner
    let r = LedgerRefines;
    assert_eq!(r.refine("revision_set", &Value::Number(1.0)), Ok(true));
    assert_eq!(r.refine("revision_set", &Value::Number(0.0)), Ok(false));
    assert_eq!(
        r.refine("not_negative_zero", &Value::String("-0".to_owned())),
        Ok(false)
    );
    assert_eq!(
        r.refine("not_negative_zero", &Value::String("-0.00".to_owned())),
        Ok(false)
    );
    assert_eq!(
        r.refine("not_negative_zero", &Value::String("-0.01".to_owned())),
        Ok(true)
    );
    assert_eq!(
        r.refine(
            "seq_within_int8",
            &Value::String("9223372036854775807".to_owned())
        ),
        Ok(true)
    );
    assert_eq!(
        r.refine(
            "seq_within_int8",
            &Value::String("9223372036854775808".to_owned())
        ),
        Ok(false)
    );
    assert!(r.refine("unknown_refiner", &Value::Undefined).is_err());
    assert!(r.super_refine("unknown_super", &Value::Undefined).is_err());
}
