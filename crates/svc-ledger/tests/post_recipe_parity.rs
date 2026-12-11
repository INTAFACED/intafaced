//! The `post-recipe` slice's door against what the TypeScript answered (`tests/fixtures/post-recipe.golden.jsonl`,
//! written by `scripts/record-door.mjs` before the TypeScript service was deleted, and
//! `tests/fixtures/post-recipe-bank.golden.jsonl` and `post-recipe-bank-2.golden.jsonl`, svc-bank's recipes (its
//! transfer, holds on received funds and earn pools; then its loans, business approvals and payroll, ramps, card holds
//! and cashback), `post-recipe-ops.golden.jsonl`, svc-ops' staff holds, and `post-recipe-token.golden.jsonl`, svc-token's staking, burn
//! and emission, `post-recipe-campaigns.golden.jsonl`, svc-campaigns' locked rewards and launch path, and
//! `post-recipe-p2p.golden.jsonl`, svc-p2p's escrow, `post-recipe-market.golden.jsonl`, svc-market's purchases, and
//! `post-recipe-trade.golden.jsonl`, `post-recipe-trade-2.golden.jsonl`, `post-recipe-trade-3.golden.jsonl` and
//! `post-recipe-trade-4.golden.jsonl`, svc-trade's recipes (its builder fees to its futures close legs; then its futures
//! margin; then its spot holds and a call's attribution; then its spot fills and a fill's attribution), and
//! `post-recipe-trade-5.golden.jsonl`, the fee charge in both modes (svc-agents' in the asset, svc-trade's in the
//! token; the frozen file named it first, so it holds the frozen fee charge bodies), and `post-recipe-pay.golden.jsonl`,
//! svc-pay's ramps (a deposit the chain took back, and its deposits and withdrawals with the quoted fee), written by `scripts/record-post-recipe.mjs` from
//! the ledger client's record and recipes through a stand-in of the deleted door that replays the first file exactly):
//! for each recorded body and each caller, `handleS2sPostRecipe`'s refusal on the
//! wire, or the post it handed the ledger once `postChecked` had run the caller binding and the recipe gate. The Rust
//! door must refuse the same bodies with the same status and body, and build the same post from the rest: the same key,
//! module, reason, meta and legs, so a booking through either door is the same booking.
//!
//! The four binding checks that read the book come after the recipe gate; the recorder stops if one reads for a recipe
//! on this door, so none applies here. `tests/conformance/` runs the slice's Postgres test against the binary.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use service_kit::json::{self, Json};
use svc_ledger::errors::{self, Failure};
use svc_ledger::posting::gate::{self, Caller};
use svc_ledger::posting::recipe_door::{self, NAMES};
use svc_ledger::posting::rules;

const GOLDEN: &str = include_str!("fixtures/post-recipe.golden.jsonl");
const BANK: &str = include_str!("fixtures/post-recipe-bank.golden.jsonl");
const BANK_2: &str = include_str!("fixtures/post-recipe-bank-2.golden.jsonl");
const OPS: &str = include_str!("fixtures/post-recipe-ops.golden.jsonl");
const TOKEN: &str = include_str!("fixtures/post-recipe-token.golden.jsonl");
const CAMPAIGNS: &str = include_str!("fixtures/post-recipe-campaigns.golden.jsonl");
const P2P: &str = include_str!("fixtures/post-recipe-p2p.golden.jsonl");
const MARKET: &str = include_str!("fixtures/post-recipe-market.golden.jsonl");
const TRADE: &str = include_str!("fixtures/post-recipe-trade.golden.jsonl");
const TRADE_2: &str = include_str!("fixtures/post-recipe-trade-2.golden.jsonl");
const TRADE_3: &str = include_str!("fixtures/post-recipe-trade-3.golden.jsonl");
const TRADE_4: &str = include_str!("fixtures/post-recipe-trade-4.golden.jsonl");
const TRADE_5: &str = include_str!("fixtures/post-recipe-trade-5.golden.jsonl");
const PAY: &str = include_str!("fixtures/post-recipe-pay.golden.jsonl");
const PAY_CHARGEBACKS: &str = include_str!("fixtures/post-recipe-pay-chargebacks.golden.jsonl");
const PAY_FX: &str = include_str!("fixtures/post-recipe-pay-fx.golden.jsonl");
const PAY_2: &str = include_str!("fixtures/post-recipe-pay-2.golden.jsonl");
const PAY_3: &str = include_str!("fixtures/post-recipe-pay-3.golden.jsonl");

/// A recorded caller (`{ kind, service }`, `{ kind, claimed }`, or `null` for a direct call).
fn caller_of(c: &Json) -> Option<Caller> {
    match c.get("kind") {
        Some(Json::String(k)) if k == "bound" => match c.get("service") {
            Some(Json::String(s)) => Some(Caller::Bound(s.clone())),
            _ => panic!("a bound caller with no service"),
        },
        Some(Json::String(k)) if k == "legacy" => Some(Caller::Legacy(match c.get("claimed") {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        })),
        _ => None,
    }
}

/// Keys sorted at every level: the recorded post is the TypeScript ledger's object, whose key order is its own.
fn sorted(j: &Json) -> Json {
    match j {
        Json::Object(fields) => {
            let mut f: Vec<_> = fields.iter().map(|(k, v)| (k.clone(), sorted(v))).collect();
            f.sort_by(|a, b| a.0.cmp(&b.0));
            Json::Object(f)
        }
        Json::Array(items) => Json::Array(items.iter().map(sorted).collect()),
        other => other.clone(),
    }
}

fn refused(f: &Failure) -> Json {
    let (status, body) = errors::http_error(f);
    Json::obj([("status", Json::int(i64::from(status))), ("body", body)])
}

/// What the Rust door does with one body for one caller, written as the recording writes it.
fn rust_answer(caller: Option<&Caller>, body: Option<&Json>) -> Json {
    let prepared = match recipe_door::prepare(caller, body) {
        Ok(p) => p,
        Err(f) => return refused(&f),
    };
    // `postChecked` before the ledger: the caller binding (the recording passes no binding options, so no keys are
    // configured), then the recipe gate.
    let r = rules::read_post(&prepared.post).unwrap();
    if let Some(caller) = caller
        && let (_, Err(f)) = gate::apply_binding(caller, &r, false, false)
    {
        return refused(&f);
    }
    if let Err(f) = gate::assert_known_recipe(&r) {
        return refused(&f);
    }
    assert_eq!(
        prepared.post.get("idempotencyKey"),
        Some(&Json::str(prepared.idempotency_key.clone()))
    );
    assert_eq!(
        prepared.post.get("module"),
        Some(&Json::str(prepared.module.clone()))
    );
    assert_eq!(
        prepared.post.get("reason"),
        Some(&Json::str(prepared.reason.clone()))
    );
    Json::obj([("post", prepared.post)])
}

/// One recording held: the recipes it was made for, and its answers that differ from the Rust door's.
struct Held {
    recipes: Vec<String>,
    cases: usize,
    posts: usize,
    differ: Vec<String>,
}

/// `superseded`: recipes a later recording holds; a body naming one is judged there, not here.
fn hold(golden: &str, superseded: &[String]) -> Held {
    let mut lines = golden.lines();
    let head = json::parse(lines.next().unwrap()).unwrap();
    let Some(Json::Array(recipes)) = head.get("recipes") else {
        panic!("no recipes")
    };
    let recipes = recipes
        .iter()
        .map(|r| match r {
            Json::String(s) => s.clone(),
            _ => panic!("a recipe is its name"),
        })
        .collect();
    let Some(Json::Array(callers)) = head.get("callers") else {
        panic!("no callers")
    };
    let callers: Vec<_> = callers.iter().map(caller_of).collect();
    let Some(Json::Array(answers)) = head.get("answers") else {
        panic!("no answers")
    };
    let answers: Vec<Json> = answers
        .iter()
        .map(|a| match a {
            Json::String(s) => json::parse(s).unwrap(),
            _ => panic!("an answer is its JSON text"),
        })
        .collect();

    let (mut cases, mut posts, mut differ) = (0usize, 0usize, Vec::new());
    for line in lines {
        let case = json::parse(line).unwrap();
        let Json::Array(case) = case else {
            panic!("a case is [body, answers]")
        };
        let body = match &case[0] {
            Json::String(text) => Some(json::parse(text).unwrap()),
            Json::Null => None,
            _ => panic!("a body is its JSON text"),
        };
        if let Some(Json::String(r)) = body.as_ref().and_then(|b| match b {
            Json::Object(_) => b.get("recipe"),
            _ => None,
        }) && superseded.contains(r)
        {
            continue;
        }
        let Json::Array(said) = &case[1] else {
            panic!("answers per caller")
        };
        for (caller, index) in callers.iter().zip(said) {
            let Json::Number(i) = index else {
                panic!("an answer index")
            };
            #[allow(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "an index the recorder wrote"
            )]
            let want = &answers[*i as usize];
            let got = rust_answer(caller.as_ref(), body.as_ref());
            cases += 1;
            if want.get("post").is_some() {
                posts += 1;
            }
            if sorted(want) != sorted(&got) {
                differ.push(format!(
                    "body {} caller {caller:?}\n  ts:   {}\n  rust: {}",
                    body.as_ref()
                        .map_or_else(|| "undefined".to_owned(), Json::compact),
                    want.compact(),
                    got.compact()
                ));
            }
        }
    }
    Held {
        recipes,
        cases,
        posts,
        differ,
    }
}

#[test]
fn the_door_refuses_and_builds_what_the_typescript_door_does() {
    let bank = hold(BANK, &[]);
    let bank_2 = hold(BANK_2, &[]);
    let ops = hold(OPS, &[]);
    let token = hold(TOKEN, &[]);
    let campaigns = hold(CAMPAIGNS, &[]);
    let p2p = hold(P2P, &[]);
    let market = hold(MARKET, &[]);
    let trade = hold(TRADE, &[]);
    let trade_2 = hold(TRADE_2, &[]);
    let trade_3 = hold(TRADE_3, &[]);
    let trade_4 = hold(TRADE_4, &[]);
    let trade_5 = hold(TRADE_5, &[]);
    let pay = hold(PAY, &[]);
    let pay_chargebacks = hold(PAY_CHARGEBACKS, &[]);
    let pay_fx = hold(PAY_FX, &[]);
    let pay_2 = hold(PAY_2, &[]);
    let pay_3 = hold(PAY_3, &[]);
    // The deleted service did not post `deposit`: its frozen answers for that name are the door before it took it, and
    // the svc-bank recordings hold those bodies now.
    let superseded: Vec<String> = bank
        .recipes
        .iter()
        .chain(&bank_2.recipes)
        .chain(&ops.recipes)
        .chain(&token.recipes)
        .chain(&campaigns.recipes)
        .chain(&p2p.recipes)
        .chain(&market.recipes)
        .chain(&trade.recipes)
        .chain(&trade_2.recipes)
        .chain(&trade_3.recipes)
        .chain(&trade_4.recipes)
        .chain(&trade_5.recipes)
        .chain(&pay.recipes)
        .chain(&pay_chargebacks.recipes)
        .chain(&pay_fx.recipes)
        .chain(&pay_2.recipes)
        .chain(&pay_3.recipes)
        .cloned()
        .collect();
    let frozen = hold(GOLDEN, &superseded);
    assert_eq!(
        frozen
            .recipes
            .iter()
            .chain(&bank.recipes)
            .chain(&bank_2.recipes)
            .chain(&ops.recipes)
            .chain(&token.recipes)
            .chain(&campaigns.recipes)
            .chain(&p2p.recipes)
            .chain(&market.recipes)
            .chain(&trade.recipes)
            .chain(&trade_2.recipes)
            .chain(&trade_3.recipes)
            .chain(&trade_4.recipes)
            // `trade_5` holds `feeCharge`, which the frozen file already names in its place.
            .chain(&pay.recipes)
            .chain(&pay_chargebacks.recipes)
            .chain(&pay_fx.recipes)
            .chain(&pay_2.recipes)
            .chain(&pay_3.recipes)
            .map(String::as_str)
            .collect::<Vec<_>>(),
        NAMES,
        "the door posts the recipes the TypeScript door posts"
    );
    for (name, held) in [
        ("post-recipe", &frozen),
        ("post-recipe-bank", &bank),
        ("post-recipe-bank-2", &bank_2),
        ("post-recipe-ops", &ops),
        ("post-recipe-token", &token),
        ("post-recipe-campaigns", &campaigns),
        ("post-recipe-p2p", &p2p),
        ("post-recipe-market", &market),
        ("post-recipe-trade", &trade),
        ("post-recipe-trade-2", &trade_2),
        ("post-recipe-trade-3", &trade_3),
        ("post-recipe-trade-4", &trade_4),
        ("post-recipe-trade-5", &trade_5),
        ("post-recipe-pay", &pay),
        ("post-recipe-pay-chargebacks", &pay_chargebacks),
        ("post-recipe-pay-fx", &pay_fx),
        ("post-recipe-pay-2", &pay_2),
        ("post-recipe-pay-3", &pay_3),
    ] {
        assert!(
            held.posts > 0,
            "{name}: no recorded body reached the ledger"
        );
        assert!(
            held.differ.is_empty(),
            "{name}: {} of {} answers differ:\n{}",
            held.differ.len(),
            held.cases,
            held.differ.join("\n")
        );
        println!(
            "{name} parity: {} answers, {} of them posts, all the same",
            held.cases, held.posts
        );
    }
}
