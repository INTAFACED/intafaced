//! What each door of the ledger takes and refuses: one row for each rule its input holds.
//! A row is `[door, input, answer]`. The answer is `ok`, `ok <what it becomes>`, or each refusal as `field: words`.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use service_kit::json::{self, Json};
use service_kit::schema::{Outcome, Value, issues_json};
use svc_ledger::door;

const ROWS: &str = include_str!("fixtures/input-rules.jsonl");

fn text(j: &Json) -> String {
    match j {
        Json::String(s) => s.clone(),
        other => other.compact(),
    }
}

fn refusals(issues: &Json) -> String {
    let Json::Array(issues) = issues else {
        panic!("issues are a list")
    };
    let one = |issue: &Json| {
        let path = match issue.get("path") {
            Some(Json::Array(p)) if !p.is_empty() => {
                p.iter().map(text).collect::<Vec<_>>().join(".")
            }
            _ => "input".to_owned(),
        };
        format!("{path}: {}", text(issue.get("message").unwrap()))
    };
    issues.iter().map(one).collect::<Vec<_>>().join("; ")
}

fn answer(door: &str, input: Option<&str>) -> String {
    let value = input.map_or(Value::Undefined, |t| {
        Value::from_json(&json::parse(t).unwrap())
    });
    match door::parse(door, value) {
        Ok(Outcome::Ok(out)) => match out.to_json().map(|j| j.compact()) {
            Some(same) if Some(same.as_str()) == input => "ok".to_owned(),
            Some(other) => format!("ok {other}"),
            None => "ok undefined".to_owned(),
        },
        Ok(Outcome::Issues(issues)) => refusals(&issues_json(&issues)),
        Err(thrown) => format!("throws {thrown}"),
    }
}

#[test]
fn every_door_takes_and_refuses_what_its_rules_say() {
    let mut wrong = Vec::new();
    for line in ROWS.lines() {
        let Json::Array(row) = json::parse(line).unwrap() else {
            panic!("a row is a list")
        };
        let [Json::String(door), input, Json::String(want)] = row.as_slice() else {
            panic!("a row: door, input, answer")
        };
        let input = match input {
            Json::String(t) => Some(t.as_str()),
            _ => None,
        };
        let got = answer(door, input);
        if &got != want {
            wrong.push(format!(
                "{door} {}\n  want {want}\n  got  {got}",
                input.unwrap_or("nothing")
            ));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
