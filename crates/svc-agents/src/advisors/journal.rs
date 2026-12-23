use std::sync::Arc;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};

pub const JOURNAL_UNAVAILABLE: &str = "agents.coach_journal_unavailable";
pub const JOURNAL_NOT_OWN: &str = "agents.coach_journal_not_own";
pub const JOURNAL_FORBIDDEN: &str = "agents.coach_journal_forbidden";

pub trait JournalReader: Send + Sync {
    fn after_loss(&self, forwarded: &[(String, String)], owner: &str)
    -> Result<Json, &'static str>;
}

pub const AFTER_LOSS_PATH: &str = "/trpc/journal.afterLoss";

pub struct TradeJournalHttp {
    pub base_url: String,
    pub fetch: Arc<dyn Fetch>,
}

pub fn refusal_of(status: u16, body: &str) -> &'static str {
    let cause = json::parse(body).ok().and_then(|b| {
        b.get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"))
            .cloned()
    });
    match cause {
        Some(Json::String(c)) if c == "trade.journal_wallet_not_own" => JOURNAL_NOT_OWN,
        _ if matches!(status, 401 | 403) => JOURNAL_FORBIDDEN,
        _ => JOURNAL_UNAVAILABLE,
    }
}

impl JournalReader for TradeJournalHttp {
    fn after_loss(
        &self,
        forwarded: &[(String, String)],
        owner: &str,
    ) -> Result<Json, &'static str> {
        if forwarded.is_empty() {
            return Err(JOURNAL_FORBIDDEN);
        }
        let payload = Json::obj([("owner", Json::str(owner))]).compact();
        let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
        headers.extend(forwarded.iter().cloned());
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: format!("{}{AFTER_LOSS_PATH}", self.base_url.trim_end_matches('/')),
                headers,
                body: Some(payload),
                timeout_ms: Some(30_000),
                refuse_redirect: false,
            })
            .map_err(|_| JOURNAL_UNAVAILABLE)?;
        if !res.ok() {
            return Err(refusal_of(res.status, &res.body));
        }
        let data = json::parse(&res.body)
            .ok()
            .and_then(|b| b.get("result").and_then(|r| r.get("data")).cloned());
        match data {
            Some(d) if matches!(d.get("trades"), Some(Json::Array(_))) => Ok(d),
            _ => Err(JOURNAL_UNAVAILABLE),
        }
    }
}

fn text_of(v: Option<&Json>) -> String {
    match v {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Number(n)) => json::js_number_string(*n),
        _ => "unknown".to_owned(),
    }
}

pub fn journal_system_prompt(journal: &Json) -> String {
    let asset = text_of(journal.get("feeAsset"));
    let mut lines = vec![
        "You are the Trading Coach. Explain, from only these trades of the person's own journal, each opened after a losing close, \
         the pattern they show, and suggest a pause after a loss or the person's own cool-down rule. Never make a buy or sell call, \
         name a price, or promise returns."
            .to_owned(),
    ];
    if let Some(Json::Array(trades)) = journal.get("trades") {
        lines.extend(trades.iter().map(|t| {
            format!(
                "- {} opened {} min after a losing close of {} {asset}; it made {} {asset} ({}R)",
                text_of(t.get("symbol")),
                text_of(t.get("minutesAfter")),
                text_of(t.get("loss").and_then(|l| l.get("netPnl"))),
                text_of(t.get("netPnl")),
                text_of(t.get("rMultiple")),
            )
        }));
    }
    lines.push(format!(
        "Together: {} {asset}, {}R over {} of them with a stop set before entry.",
        text_of(journal.get("netPnl")),
        text_of(journal.get("r")),
        text_of(journal.get("rCount")),
    ));
    lines.join("\n")
}
