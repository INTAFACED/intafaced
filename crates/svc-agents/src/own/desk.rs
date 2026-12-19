use std::sync::Arc;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::jsregex::Regex;
use service_kit::s2s::{CallSigner, js_length};
use service_kit::schema::js_trim;
use service_kit::tokens::is_guid;

use crate::runtime::eligibility::Law;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Article {
    pub article_key: String,
    pub title_key: String,
    pub body_key: String,
}

impl Article {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("articleKey", Json::str(self.article_key.clone())),
            ("titleKey", Json::str(self.title_key.clone())),
            ("bodyKey", Json::str(self.body_key.clone())),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeskSearch {
    Ok(Vec<Article>),
    Unreachable,
    LimitUnset,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeskAccount {
    Ok {
        user_id: String,
        status: String,
        kyc_tier: String,
    },
    Unread,
    Unreachable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeskComment {
    Ok { id: String, ticket_id: String },
    Missing,
    Refused(String),
    Unreachable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommentInput {
    pub ticket_id: String,
    pub body: String,
    pub client_request_id: String,
}

pub trait SupportDesk: Send + Sync {
    fn search_kb(&self, query: &str, limit: Option<i64>) -> DeskSearch;
    fn read_account(&self, user_id: &str) -> DeskAccount;
    fn comments(&self) -> bool {
        true
    }
    fn comment_ticket(&self, input: &CommentInput, headers: &[(String, String)]) -> DeskComment;
}

pub fn kb_search_page(limit: Option<i64>) -> Option<i64> {
    limit.filter(|n| *n >= 1).map(|n| n.min(500))
}

const MAX_BODY: usize = 4_000;

const MONEY_INVENT: &str = r"/\b(i (have )?refunded|balance (is|now) \d+|credited \$?\d+|wired \$?\d+|sent you \$?\d+|payout of)\b/";

pub fn draft_ticket_comment(
    ticket_id: Option<&str>,
    body: Option<&str>,
) -> Result<(String, String), &'static str> {
    let ticket = js_trim(ticket_id.unwrap_or(""));
    if ticket.is_empty() {
        return Err("missing_ticket");
    }
    let body = js_trim(body.unwrap_or(""));
    if js_length(body) < 1 {
        return Err("empty_body");
    }
    if js_length(body) > MAX_BODY {
        return Err("body_too_long");
    }
    let invent = Regex::new(MONEY_INVENT).is_ok_and(|r| r.test(&body.to_ascii_lowercase()));
    if invent {
        return Err("money_invent_language");
    }
    Ok((ticket.to_owned(), body.to_owned()))
}

pub type KbSearch = Result<Vec<Article>, &'static str>;

pub fn kb_result_json(articles: &[Article]) -> Json {
    Json::obj([
        ("status", Json::str("ok")),
        ("tool", Json::str("support.kb.search")),
        (
            "articles",
            Json::Array(articles.iter().map(Article::to_json).collect()),
        ),
    ])
}

fn is_key_like(value: &str) -> bool {
    Regex::new(r"/^[a-z0-9]+(?:[._-][a-z0-9]+)+$/")
        .is_ok_and(|r| r.test(&js_trim(value).to_ascii_lowercase()))
}

fn tier_tools<'a>(law: Option<&'a Law>, tier: &str) -> Result<&'a [String], &'static str> {
    let Some(Law::Published(matrix)) = law else {
        return Err("tier_law_blank");
    };
    if matrix.is_empty() {
        return Err("tier_law_blank");
    }
    let tier = js_trim(tier);
    if tier.is_empty() {
        return Err("tier_not_granted");
    }
    matrix
        .iter()
        .find(|(t, _)| t == tier)
        .map(|(_, g)| g.tools.as_slice())
        .ok_or("tier_not_granted")
}

pub fn kb_search(
    desk: Option<&dyn SupportDesk>,
    law: Option<&Law>,
    requester: &str,
    tier: &str,
    query: &str,
    limit: Option<i64>,
) -> KbSearch {
    const TOOL: &str = "support.kb.search";
    let Some(desk) = desk else {
        return Err("desk_plane_dark");
    };
    let allowed = tier_tools(law, tier)?;
    if !allowed.iter().any(|t| t == TOOL) {
        return Err("tool_not_in_tier");
    }
    if js_trim(requester).is_empty() {
        return Err("missing_requester");
    }
    let Some(page) = kb_search_page(limit) else {
        return Err("kb_search_limit_unset");
    };
    match desk.search_kb(query, Some(page)) {
        DeskSearch::LimitUnset => Err("kb_search_limit_unset"),
        DeskSearch::Unreachable => Err("no_live_kb"),
        DeskSearch::Ok(articles) => {
            if articles.is_empty() {
                return Err("kb_empty");
            }
            if articles.iter().any(|a| {
                !is_key_like(&a.article_key)
                    || !is_key_like(&a.title_key)
                    || !is_key_like(&a.body_key)
            }) {
                return Err("incomplete_article");
            }
            Ok(articles)
        }
    }
}

fn encode_uri_component(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn unwrap_trpc(body: Json) -> Json {
    match body.get("result").and_then(|r| r.get("data")) {
        Some(data) => match data.get("json") {
            Some(inner) if matches!(data, Json::Object(_)) => inner.clone(),
            _ => data.clone(),
        },
        None => body,
    }
}

fn str_field<'a>(v: &'a Json, key: &str) -> Option<&'a str> {
    match v.get(key) {
        Some(Json::String(s)) => Some(s.as_str()),
        _ => None,
    }
}

fn optional_is(v: &Json, key: &str, ok: impl Fn(&Json) -> bool) -> bool {
    v.get(key).is_none_or(&ok)
}

fn text_between(v: &Json, min: usize, max: usize) -> bool {
    matches!(v, Json::String(s) if (min..=max).contains(&js_length(s)))
}

fn positive_int(v: &Json) -> bool {
    matches!(v, Json::Number(n) if n.fract() == 0.0 && *n > 0.0)
}

fn article_of(v: &Json) -> Option<Article> {
    if !matches!(v, Json::Object(_)) {
        return None;
    }
    let non_empty = |k: &str| str_field(v, k).filter(|s| !s.is_empty()).map(str::to_owned);
    let typed = optional_is(v, "version", positive_int)
        && optional_is(v, "revision", positive_int)
        && optional_is(v, "published", |j| matches!(j, Json::Bool(_)))
        && optional_is(v, "category", |j| text_between(j, 1, 200))
        && optional_is(
            v,
            "tags",
            |j| matches!(j, Json::Array(items) if items.len() <= 20 && items.iter().all(|t| text_between(t, 1, 200))),
        )
        && optional_is(v, "language", |j| text_between(j, 2, 32))
        && optional_is(v, "title", |j| text_between(j, 1, usize::MAX))
        && optional_is(v, "body", |j| text_between(j, 1, usize::MAX));
    if !typed {
        return None;
    }
    Some(Article {
        article_key: non_empty("id")?,
        title_key: non_empty("titleKey")?,
        body_key: non_empty("bodyKey")?,
    })
}

pub struct SupportDeskHttp {
    pub support_url: String,
    pub identity_url: Option<String>,
    pub identity_signer: CallSigner,
    pub fetch: Arc<dyn Fetch>,
}

impl SupportDeskHttp {
    fn base(&self) -> &str {
        self.support_url.trim_end_matches('/')
    }
}

impl SupportDesk for SupportDeskHttp {
    fn search_kb(&self, query: &str, limit: Option<i64>) -> DeskSearch {
        let Some(page) = kb_search_page(limit) else {
            return DeskSearch::LimitUnset;
        };
        let input = Json::obj([("q", Json::str(query)), ("limit", Json::int(page))]).compact();
        let res = self.fetch.fetch(&HttpRequest {
            method: "GET".to_owned(),
            url: format!(
                "{}/trpc/searchKb?input={}",
                self.base(),
                encode_uri_component(&input)
            ),
            headers: vec![("accept".to_owned(), "application/json".to_owned())],
            body: None,
            timeout_ms: None,
            refuse_redirect: false,
        });
        let Ok(res) = res else {
            return DeskSearch::Unreachable;
        };
        if !res.ok() {
            return DeskSearch::Unreachable;
        }
        let body = json::parse(&res.body).unwrap_or(Json::Null);
        let Json::Array(items) = unwrap_trpc(body) else {
            return DeskSearch::Unreachable;
        };
        items
            .iter()
            .map(article_of)
            .collect::<Option<Vec<_>>>()
            .map_or(DeskSearch::Unreachable, DeskSearch::Ok)
    }

    fn read_account(&self, user_id: &str) -> DeskAccount {
        let Some(base) = self
            .identity_url
            .as_deref()
            .map(|u| u.trim_end_matches('/'))
            .filter(|u| !u.is_empty())
        else {
            return DeskAccount::Unread;
        };
        let path = format!("/internal/account/{}", encode_uri_component(user_id));
        let Ok(signed) = self
            .identity_signer
            .sign("", "GET", &path, "application/json")
        else {
            return DeskAccount::Unreachable;
        };
        let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
        headers.extend(signed);
        let Ok(res) = self.fetch.fetch(&HttpRequest {
            method: "GET".to_owned(),
            url: format!("{base}{path}"),
            headers,
            body: None,
            timeout_ms: None,
            refuse_redirect: false,
        }) else {
            return DeskAccount::Unreachable;
        };
        if !res.ok() {
            return DeskAccount::Unread;
        }
        let body = json::parse(&res.body).unwrap_or(Json::Null);
        let (Some(id), Some(status), Some(tier)) = (
            str_field(&body, "userId"),
            str_field(&body, "status"),
            str_field(&body, "kycTier"),
        ) else {
            return DeskAccount::Unread;
        };
        let shaped = is_guid(id)
            && ["active", "frozen", "closed"].contains(&status)
            && ["none", "basic", "full", "institutional"].contains(&tier)
            && optional_is(&body, "archived", |j| matches!(j, Json::Bool(_)));
        if !shaped || id != user_id {
            return DeskAccount::Unread;
        }
        DeskAccount::Ok {
            user_id: id.to_owned(),
            status: status.to_owned(),
            kyc_tier: tier.to_owned(),
        }
    }

    fn comment_ticket(&self, input: &CommentInput, forwarded: &[(String, String)]) -> DeskComment {
        let body = Json::obj([
            ("ticketId", Json::str(input.ticket_id.clone())),
            ("body", Json::str(input.body.clone())),
            (
                "clientRequestId",
                Json::str(input.client_request_id.clone()),
            ),
        ])
        .compact();
        let mut headers = vec![
            ("accept".to_owned(), "application/json".to_owned()),
            ("content-type".to_owned(), "application/json".to_owned()),
        ];
        headers.extend(forwarded.iter().cloned());
        let Ok(res) = self.fetch.fetch(&HttpRequest {
            method: "POST".to_owned(),
            url: format!("{}/trpc/comment", self.base()),
            headers,
            body: Some(body),
            timeout_ms: None,
            refuse_redirect: false,
        }) else {
            return DeskComment::Unreachable;
        };
        if res.status == 404 {
            return DeskComment::Missing;
        }
        if !res.ok() {
            return if (400..500).contains(&res.status) {
                DeskComment::Refused("desk_refused".to_owned())
            } else {
                DeskComment::Unreachable
            };
        }
        let reply = unwrap_trpc(json::parse(&res.body).unwrap_or(Json::Null));
        let shaped = ["id", "ticketId", "authorId"]
            .iter()
            .all(|k| str_field(&reply, k).is_some_and(is_guid))
            && str_field(&reply, "authorRole").is_some_and(|r| r == "user" || r == "operator")
            && str_field(&reply, "visibility").is_some_and(|v| v == "public" || v == "internal")
            && reply
                .get("body")
                .is_some_and(|b| text_between(b, 1, 10_000))
            && str_field(&reply, "createdAt").is_some();
        match (
            shaped,
            str_field(&reply, "id"),
            str_field(&reply, "ticketId"),
        ) {
            (true, Some(id), Some(ticket)) if ticket == input.ticket_id => DeskComment::Ok {
                id: id.to_owned(),
                ticket_id: ticket.to_owned(),
            },
            _ => DeskComment::Unreachable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_comment_is_drafted_only_from_a_real_ticket_and_body_that_invent_no_money() {
        assert_eq!(
            draft_ticket_comment(Some(" t "), Some(" b ")),
            Ok(("t".to_owned(), "b".to_owned()))
        );
        assert_eq!(draft_ticket_comment(None, Some("b")), Err("missing_ticket"));
        assert_eq!(
            draft_ticket_comment(Some("t"), Some("  ")),
            Err("empty_body")
        );
        assert_eq!(
            draft_ticket_comment(Some("t"), Some(&"x".repeat(4001))),
            Err("body_too_long")
        );
        for body in [
            "I have REFUNDED you",
            "your balance is 40",
            "Credited $5 today",
            "a payout of",
        ] {
            assert_eq!(
                draft_ticket_comment(Some("t"), Some(body)),
                Err("money_invent_language"),
                "{body}"
            );
        }
    }

    #[test]
    fn the_page_size_is_never_invented() {
        assert_eq!(kb_search_page(None), None);
        assert_eq!(kb_search_page(Some(0)), None);
        assert_eq!(kb_search_page(Some(5)), Some(5));
        assert_eq!(kb_search_page(Some(9_000)), Some(500));
    }
}
