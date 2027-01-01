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
const CAMPAIGNS: &str = include_str!("fixtures/recipes/campaigns.jsonl");
const TRADE: &str = include_str!("fixtures/recipes/trade.jsonl");
const PAY: &str = include_str!("fixtures/recipes/pay.jsonl");
const BANK: &str = include_str!("fixtures/recipes/bank.jsonl");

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

fn rust_answer(caller: Option<&Caller>, body: Option<&Json>) -> Json {
    let prepared = match recipe_door::prepare(caller, body) {
        Ok(p) => p,
        Err(f) => return refused(&f),
    };
    let r = rules::read_post(&prepared.post).unwrap();
    if let Some(caller) = caller
        && let (_, Err(f)) = gate::apply_binding(caller, &r, false)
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

struct Held {
    recipes: Vec<String>,
    cases: usize,
    posts: usize,
    differ: Vec<String>,
}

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
            let Some(want) = service_kit::json::whole(*i)
                .and_then(|i| usize::try_from(i).ok())
                .and_then(|i| answers.get(i))
            else {
                panic!("an answer index")
            };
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
    let campaigns = hold(CAMPAIGNS, &[]);
    let trade = hold(TRADE, &[]);
    let pay = hold(PAY, &[]);
    let bank = hold(BANK, &[]);
    let superseded: Vec<String> = campaigns
        .recipes
        .iter()
        .chain(&trade.recipes)
        .chain(&pay.recipes)
        .chain(&bank.recipes)
        .cloned()
        .collect();
    let frozen = hold(GOLDEN, &superseded);
    assert_eq!(
        frozen
            .recipes
            .iter()
            .chain(&campaigns.recipes)
            .chain(&trade.recipes)
            .chain(&pay.recipes)
            .chain(&bank.recipes)
            .map(String::as_str)
            .collect::<Vec<_>>(),
        NAMES,
        "the door posts the recipes the TypeScript door posts"
    );
    for (name, held) in [
        ("post-recipe", &frozen),
        ("post-recipe-campaigns", &campaigns),
        ("post-recipe-trade", &trade),
        ("post-recipe-pay", &pay),
        ("post-recipe-bank", &bank),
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
