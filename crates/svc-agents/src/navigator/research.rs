use service_kit::json::Json;
use service_kit::schema::js_trim;

use crate::audit::param;
use crate::runtime::{RunError, denied};

use super::ports::{TradeData, read_live_quote, symbol_to_market_id};
use super::tools::date_parse;

pub const RESEARCH_MAX_MARKETS: usize = 5;

pub const RESEARCH_ASSUMPTIONS: [&str; 2] = ["last_trade_at_observation", "named_markets_only"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Research {
    pub scale: Option<Vec<String>>,
    pub environment: String,
}

impl Research {
    pub fn unwired() -> Research {
        Research {
            scale: None,
            environment: "TEST".to_owned(),
        }
    }
}

fn upper_alnum(c: char) -> bool {
    c.is_ascii_uppercase() || c.is_ascii_digit()
}

fn word_or_slash(c: Option<&char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == '/')
}

fn ticker(c: &[char], at: usize) -> Option<usize> {
    if !c.get(at).is_some_and(char::is_ascii_uppercase) {
        return None;
    }
    let mut end = at;
    while c.get(end).copied().is_some_and(upper_alnum) {
        end += 1;
    }
    (2..=10).contains(&(end - at)).then_some(end)
}

pub fn named_markets(text: &str) -> Vec<String> {
    let c: Vec<char> = text.chars().collect();
    let mut seen: Vec<String> = Vec::new();
    let mut i = 0;
    while i < c.len() {
        let before_ok = i == 0 || !word_or_slash(c.get(i - 1));
        let found = before_ok
            .then(|| ticker(&c, i))
            .flatten()
            .filter(|slash| c.get(*slash) == Some(&'/'))
            .and_then(|slash| ticker(&c, slash + 1).map(|end| (slash, end)))
            .filter(|(_, end)| !word_or_slash(c.get(*end)));
        match found {
            Some((slash, end)) => {
                let base: String = c.get(i..slash).unwrap_or_default().iter().collect();
                let quote: String = c.get(slash + 1..end).unwrap_or_default().iter().collect();
                let market = format!("{base}/{quote}");
                if !seen.contains(&market) {
                    seen.push(market);
                }
                if seen.len() == RESEARCH_MAX_MARKETS {
                    break;
                }
                i = end;
            }
            None => i += 1,
        }
    }
    seen
}

pub fn parse_uncertainty_scale(raw: Option<&str>) -> Result<Option<Vec<String>>, String> {
    let Some(raw) = raw.filter(|r| !js_trim(r).is_empty()) else {
        return Ok(None);
    };
    let labels: Vec<String> = raw.split(',').map(|l| js_trim(l).to_owned()).collect();
    let distinct = labels
        .iter()
        .enumerate()
        .all(|(i, l)| !labels.iter().take(i).any(|p| p == l));
    if labels.len() < 2 || labels.iter().any(String::is_empty) || !distinct {
        return Err(
            "AGENTS_RESEARCH_UNCERTAINTY_SCALE needs at least two distinct comma-separated labels, lowest first".to_owned(),
        );
    }
    Ok(Some(labels))
}

pub fn research_environment(app_env: &str) -> &'static str {
    match app_env {
        "prod" => "live",
        "staging" => "testnet",
        _ => "TEST",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub id: String,
    pub market: String,
    pub value: String,
    pub observed_at: String,
}

impl Source {
    fn to_json(&self) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("market", Json::str(self.market.clone())),
            ("measure", Json::str("last_price")),
            ("value", Json::str(self.value.clone())),
            ("observedAt", Json::str(self.observed_at.clone())),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub sources: Vec<Source>,
    pub scale: Vec<String>,
    pub environment: String,
    pub system: String,
}

fn decimal(v: &str) -> bool {
    let (whole, frac) = v.split_once('.').map_or((v, None), |(w, f)| (w, Some(f)));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    digits(whole) && frac.is_none_or(digits)
}

pub fn prepare_research(
    ask: &str,
    port: Option<&dyn TradeData>,
    research: &Research,
) -> Result<Option<Plan>, RunError> {
    let markets = named_markets(ask);
    if markets.is_empty() {
        return Ok(None);
    }
    let Some(scale) = research.scale.clone() else {
        return Err(RunError::Agent(denied(
            "agents.uncertainty_scale_unset",
            "agents.refused.uncertainty_scale_unset",
            "research answer refused: the uncertainty scale is unset".to_owned(),
            vec![],
        )));
    };
    let mut sources = Vec::new();
    for market in markets {
        let missing = || {
            RunError::Agent(denied(
                "agents.provenance_missing",
                "agents.refused.provenance_missing",
                format!("research answer has no source for {market}: the market could not be read"),
                vec![param("market", market.clone())],
            ))
        };
        let quote = read_live_quote(port, &symbol_to_market_id(&market)).ok_or_else(missing)?;
        let value = quote
            .last
            .clone()
            .filter(|v| decimal(v))
            .ok_or_else(missing)?;
        let observed = date_parse(&quote.as_of).ok_or_else(missing)?;
        sources.push(Source {
            id: format!("S{}", sources.len() + 1),
            market: market.clone(),
            value,
            observed_at: observed.iso(),
        });
    }
    let mut system = vec![
        "Answer only from these sources, read by the platform just now. Cite each sentence with the id of the source it rests on, in brackets, like [S1]. A sentence with no citation is shown to the person as unsupported.".to_owned(),
    ];
    system.extend(sources.iter().map(|s| {
        format!(
            "[{}] {} last traded price {}, observed at {} ({} data).",
            s.id, s.market, s.value, s.observed_at, research.environment
        )
    }));
    Ok(Some(Plan {
        sources,
        scale,
        environment: research.environment.clone(),
        system: system.join("\n"),
    }))
}

fn js_space(c: char) -> bool {
    u16::try_from(u32::from(c)).is_ok_and(service_kit::jsregex::is_js_space)
}

pub fn split_claims(reply: &str) -> Vec<String> {
    let c: Vec<char> = reply.chars().collect();
    let mut parts = Vec::new();
    let mut start = 0;
    let mut q = 0;
    while q < c.len() {
        let after_stop = q > 0 && matches!(c.get(q - 1), Some('.' | '!' | '?'));
        let end = if after_stop && c.get(q).copied().is_some_and(js_space) {
            let mut e = q;
            while c.get(e).copied().is_some_and(js_space) {
                e += 1;
            }
            Some(e)
        } else if c.get(q) == Some(&'\n') {
            let mut e = q;
            while c.get(e) == Some(&'\n') {
                e += 1;
            }
            Some(e)
        } else {
            None
        };
        match end {
            Some(e) => {
                parts.push(
                    c.get(start..q)
                        .unwrap_or_default()
                        .iter()
                        .collect::<String>(),
                );
                start = e;
                q = e;
            }
            None => q += 1,
        }
    }
    parts.push(
        c.get(start..)
            .unwrap_or_default()
            .iter()
            .collect::<String>(),
    );
    parts
        .into_iter()
        .map(|p| js_trim(&p).to_owned())
        .filter(|p| !p.is_empty())
        .collect()
}

fn citations(claim: &str) -> Vec<String> {
    let c: Vec<char> = claim.chars().collect();
    let mut out = Vec::new();
    for i in 0..c.len() {
        if c.get(i) != Some(&'[')
            || c.get(i + 1) != Some(&'S')
            || !c.get(i + 2).is_some_and(|d| ('1'..='9').contains(d))
        {
            continue;
        }
        let mut e = i + 3;
        while e < i + 5 && c.get(e).is_some_and(char::is_ascii_digit) {
            e += 1;
        }
        if c.get(e) == Some(&']') {
            out.push(c.get(i + 1..e).unwrap_or_default().iter().collect());
        }
    }
    out
}

pub fn build_provenance(plan: &Plan, reply: &str) -> Json {
    let claims = split_claims(reply);
    let known = |id: &String| plan.sources.iter().any(|s| &s.id == id);
    let unsupported: Vec<&String> = claims
        .iter()
        .filter(|c| !citations(c).iter().any(known))
        .collect();
    let top = plan.scale.len().saturating_sub(1);
    let index = if claims.is_empty() {
        top
    } else {
        (unsupported.len() * top).div_ceil(claims.len())
    };
    let observed_at = plan
        .sources
        .iter()
        .map(|s| s.observed_at.as_str())
        .min()
        .unwrap_or("");
    let count = |n: usize| Json::int(i64::try_from(n).unwrap_or(i64::MAX));
    let texts = |v: &[String]| Json::Array(v.iter().cloned().map(Json::str).collect());
    Json::obj([
        (
            "sources",
            Json::Array(plan.sources.iter().map(Source::to_json).collect()),
        ),
        ("observedAt", Json::str(observed_at)),
        ("environment", Json::str(plan.environment.clone())),
        (
            "assumptions",
            Json::Array(RESEARCH_ASSUMPTIONS.iter().map(|a| Json::str(*a)).collect()),
        ),
        (
            "uncertainty",
            Json::obj([
                (
                    "level",
                    Json::str(plan.scale.get(index).cloned().unwrap_or_default()),
                ),
                ("scale", texts(&plan.scale)),
                ("unsupportedCount", count(unsupported.len())),
                ("claimCount", count(claims.len())),
            ]),
        ),
        (
            "unsupported",
            Json::Array(unsupported.into_iter().cloned().map(Json::str).collect()),
        ),
        ("notAdvice", Json::Bool(true)),
    ])
}
