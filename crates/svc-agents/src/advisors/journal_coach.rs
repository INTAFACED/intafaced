use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::time::Instant;

use super::coach_run::{Charge, Cited, CoachResult, RunStore, run_cited};
use super::grounding::Lesson;
use super::text::asks_for_advice;
use crate::gateway::digest_of_text;
use crate::runtime::{Rt, RunError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AfterLossTrade {
    pub trade_id: String,
    pub symbol: String,
    pub opened_at: String,
    pub loss_closed_at: String,
    pub r_multiple: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AfterLossPattern {
    pub window_minutes: i64,
    pub trades: Vec<AfterLossTrade>,
    pub total_r: Option<String>,
    pub cool_down_minutes: Option<i64>,
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "the door's schema holds these to whole minutes up to 1440"
)]
fn minutes(v: &Value) -> Option<i64> {
    v.as_number().map(|n| n as i64)
}

impl AfterLossPattern {
    pub fn from_input(v: &Value) -> AfterLossPattern {
        let text = |t: &Value, k: &str| t.get(k).as_str().unwrap_or_default().to_owned();
        AfterLossPattern {
            window_minutes: minutes(v.get("windowMinutes")).unwrap_or_default(),
            trades: v
                .get("trades")
                .as_array()
                .unwrap_or_default()
                .iter()
                .map(|t| AfterLossTrade {
                    trade_id: text(t, "tradeId"),
                    symbol: text(t, "symbol"),
                    opened_at: text(t, "openedAt"),
                    loss_closed_at: text(t, "lossClosedAt"),
                    r_multiple: t.get("rMultiple").as_str().map(str::to_owned),
                })
                .collect(),
            total_r: v.get("totalR").as_str().map(str::to_owned),
            cool_down_minutes: minutes(v.get("coolDownMinutes")),
        }
    }

    fn digest_text(&self) -> String {
        let mut lines = vec![format!(
            "{} {} {}",
            self.window_minutes,
            self.total_r.as_deref().unwrap_or("-"),
            self.cool_down_minutes
                .map_or("-".to_owned(), |m| m.to_string())
        )];
        lines.extend(self.trades.iter().map(|t| {
            format!(
                "{} {} {} {} {}",
                t.trade_id,
                t.symbol,
                t.opened_at,
                t.loss_closed_at,
                t.r_multiple.as_deref().unwrap_or("-")
            )
        }));
        lines.join("\n")
    }
}

pub fn journal_system_prompt(p: &AfterLossPattern) -> String {
    let together = p
        .total_r
        .as_deref()
        .map_or(String::new(), |r| format!(", together {r}R"));
    let mut lines = vec![
        "You are the Coach. Answer only from this person\u{2019}s own trade journal, as read below."
            .to_owned(),
        format!(
            "Trades opened within {} minutes of a losing close: {}{together}.",
            p.window_minutes,
            p.trades.len()
        ),
    ];
    lines.extend(p.trades.iter().map(|t| {
        format!(
            "- {} opened {} after a losing close at {}: {}",
            t.symbol,
            t.opened_at,
            t.loss_closed_at,
            t.r_multiple
                .as_deref()
                .map_or("no R (no stop when opened)".to_owned(), |r| format!("{r}R"))
        )
    }));
    lines.push(match p.cool_down_minutes {
        Some(m) => format!(
            "Name this pattern with these trades and suggest keeping to their own cool-down of {m} minutes after a loss."
        ),
        None => "Name this pattern with these trades and suggest a pause after a loss, or turning on their own cool-down rule.".to_owned(),
    });
    lines.push(
        "Never recommend buying, selling or any trade, and never promise returns.".to_owned(),
    );
    lines.join("\n")
}

pub struct JournalAsk<'a> {
    pub user_id: &'a str,
    pub request_id: &'a str,
    pub question: &'a str,
    pub pattern: &'a AfterLossPattern,
}

pub fn run_journal_coach(
    x: &Rt<'_>,
    store: &dyn RunStore,
    ask: &JournalAsk<'_>,
    lease_now: Instant,
) -> Result<CoachResult, RunError> {
    let question = service_kit::schema::js_trim(ask.question);
    if asks_for_advice(question) {
        return Ok(CoachResult::Refused("agents.advice_forbidden"));
    }
    run_cited(
        x,
        store,
        Cited {
            user_id: ask.user_id,
            request_id: ask.request_id,
            question,
            digest: digest_of_text(&format!(
                "journal\n{}\n{question}",
                ask.pattern.digest_text()
            )),
            system: journal_system_prompt(ask.pattern),
            citations: ask
                .pattern
                .trades
                .iter()
                .map(|t| Lesson {
                    slug: t.trade_id.clone(),
                    title: t.symbol.clone(),
                })
                .collect(),
            next_lesson: None,
            not_covered_when_empty: false,
        },
        lease_now,
    )
}

pub fn journal_json(result: &CoachResult) -> Json {
    match result {
        CoachResult::Answered {
            answer,
            engine,
            session_id,
            run_key,
            asset_id,
            charge,
            replayed,
            ..
        } => Json::obj([
            ("status", Json::str("answered")),
            ("answer", Json::str(answer.clone())),
            ("engine", Json::str(engine.clone())),
            ("sessionId", Json::str(session_id.clone())),
            ("runKey", Json::str(run_key.clone())),
            ("assetId", Json::str(asset_id.clone())),
            (
                "charge",
                match charge {
                    Charge::Settled(b) => Json::obj([
                        ("state", Json::str("settled")),
                        ("billedAmount", Json::str(b.clone())),
                    ]),
                    Charge::Unpaid(code) => Json::obj([
                        ("state", Json::str("unpaid")),
                        ("code", Json::str(code.clone())),
                    ]),
                },
            ),
            ("replayed", Json::Bool(*replayed)),
        ]),
        CoachResult::NotCovered => Json::obj([
            ("status", Json::str("refused")),
            ("code", Json::str("agents.coach_engine_unavailable")),
        ]),
        CoachResult::Refused(code) => {
            Json::obj([("status", Json::str("refused")), ("code", Json::str(*code))])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trade(id: &str, r: Option<&str>) -> AfterLossTrade {
        AfterLossTrade {
            trade_id: id.to_owned(),
            symbol: "XJRN-PERP".to_owned(),
            opened_at: "2026-12-11T10:00:00.000Z".to_owned(),
            loss_closed_at: "2026-12-11T09:55:00.000Z".to_owned(),
            r_multiple: r.map(str::to_owned),
        }
    }

    #[test]
    fn the_prompt_names_the_pattern_its_trades_and_the_persons_own_rule_and_no_trade() {
        let p = AfterLossPattern {
            window_minutes: 20,
            trades: vec![trade("a", Some("-1.9")), trade("b", None)],
            total_r: Some("-1.9".to_owned()),
            cool_down_minutes: Some(30),
        };
        let prompt = journal_system_prompt(&p);
        assert!(prompt.contains("within 20 minutes of a losing close: 2, together -1.9R."));
        assert!(prompt.contains("- XJRN-PERP opened 2026-12-11T10:00:00.000Z after a losing close at 2026-12-11T09:55:00.000Z: -1.9R"));
        assert!(prompt.contains("no R (no stop when opened)"));
        assert!(prompt.contains("their own cool-down of 30 minutes"));
        assert!(
            prompt.ends_with(
                "Never recommend buying, selling or any trade, and never promise returns."
            )
        );
        let off = journal_system_prompt(&AfterLossPattern {
            cool_down_minutes: None,
            ..p.clone()
        });
        assert!(
            off.contains("suggest a pause after a loss, or turning on their own cool-down rule")
        );
        assert_ne!(
            p.digest_text(),
            AfterLossPattern {
                trades: vec![trade("a", Some("-1.9"))],
                ..p.clone()
            }
            .digest_text()
        );
    }
}
