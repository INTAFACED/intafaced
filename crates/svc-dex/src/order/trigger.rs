//! Price-trigger orders (`order/trigger-order.ts`, `trigger-error.ts`, `trigger-ports.ts`). Edge forwards the wallet
//! session; this process does not issue one, call another service, or hold a key. A signature is stored only after it
//! recovers to the maker for the published order domain. Blank owner bounds refuse.

use std::sync::Mutex;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, js_trim, parse_amount};
use service_kit::time::{self, Instant};

use super::book::{self, Book, NewOrder, RATE_COPY, RESTING_ORDER_COPY};
use super::math::{VARIANTS, min_out_for_fill, percent_string, trigger_reached};
use super::settings::Settings;
use super::signature::{PriceOrder, recover_order_maker};
use crate::error::Refusal;
use crate::inputs::TriggerOrder;

pub const FEED_UNWIRED_MESSAGE: &str =
    "Checking the trigger against a price needs a price feed. It is switched off in this build.";
pub const RAIL_UNWIRED_MESSAGE: &str =
    "Filling through the pool needs a chain node. It is switched off in this build.";

/// `PriceRead`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PriceRead {
    Unwired,
    Stale,
    Disagree,
    Ok { price: i128, observed_at: String },
}

/// `FillQuote`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FillQuote {
    Unwired,
    InsufficientLiquidity,
    Reverted,
    Ok { take: i128, out: i128 },
}

/// `FillSend`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FillSend {
    Unwired,
    Unknown { tx_hash: Option<String> },
    Rejected { reverted: bool },
    Sent { tx_hash: String },
}

/// `FillReceipt`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Receipt {
    Pending,
    Success,
    Reverted,
    Unwired,
}

/// `PricePort`.
pub trait PricePort: Send + Sync {
    fn read(&self, token_in: &str, token_out: &str, at: Instant) -> PriceRead;
}

/// What a fill send is told (`FillSendInput`). `note` is `noteTx`: the port stores a hash through it before it answers.
pub struct SendInput<'a> {
    pub key: &'a str,
    pub order_hash: &'a str,
    pub maker: &'a str,
    pub token_in: &'a str,
    pub token_out: &'a str,
    pub take: i128,
    pub min_out: i128,
}

/// `FillQuoteInput`.
pub struct QuoteInput<'a> {
    pub order_hash: &'a str,
    pub maker: &'a str,
    pub token_in: &'a str,
    pub token_out: &'a str,
    pub amount_in: i128,
    pub reserved: i128,
}

/// `FillPort`.
pub trait FillPort: Send + Sync {
    fn quote(&self, input: &QuoteInput<'_>) -> FillQuote;
    /// `Err` is a thrown send; `note` may have run before it.
    fn send(
        &self,
        input: &SendInput<'_>,
        note: &mut dyn FnMut(&str) -> Result<(), String>,
    ) -> Result<FillSend, String>;
    fn read(&self, tx_hash: &str) -> Receipt;
}

/// The shipped ports: no feed, no chain call.
pub struct Unwired;

impl PricePort for Unwired {
    fn read(&self, _: &str, _: &str, _: Instant) -> PriceRead {
        PriceRead::Unwired
    }
}

impl FillPort for Unwired {
    fn quote(&self, _: &QuoteInput<'_>) -> FillQuote {
        FillQuote::Unwired
    }
    fn send(
        &self,
        _: &SendInput<'_>,
        _: &mut dyn FnMut(&str) -> Result<(), String>,
    ) -> Result<FillSend, String> {
        Ok(FillSend::Unwired)
    }
    fn read(&self, _: &str) -> Receipt {
        Receipt::Unwired
    }
}

/// `TriggerDeps`.
pub struct Deps {
    pub settings: Settings,
    pub price: Box<dyn PricePort>,
    pub fill: Box<dyn FillPort>,
    pub book: Mutex<Book>,
}

/// `triggerOrderTrpcError`'s status for each code.
fn status(code: &str) -> &'static str {
    match code {
        "dex.order.principal_required" => "UNAUTHORIZED",
        "dex.order.not_found" => "NOT_FOUND",
        "dex.order.conflict" => "CONFLICT",
        c if c.ends_with("_invalid")
            || c == "dex.order.bad_request"
            || c == "dex.order.signature_required" =>
        {
            "BAD_REQUEST"
        }
        _ => "PRECONDITION_FAILED",
    }
}

/// `refuseTrigger(code, message)`.
pub fn refuse<T>(code: &str, message: impl Into<String>) -> Result<T, Refusal> {
    Err(Refusal::new(status(code), code, message))
}

fn blank(v: Option<&str>) -> bool {
    v.is_none_or(|s| js_trim(s).is_empty())
}

fn positive(raw: &str, unset: &str, invalid: &str, label: &str) -> Result<i128, Refusal> {
    if js_trim(raw).is_empty() {
        return refuse(unset, format!("{label} is blank; it is not filled in"));
    }
    let Ok(parsed) = parse_amount(js_trim(raw)) else {
        return refuse(
            invalid,
            format!("{label} must be a decimal string with at most 18 decimal places"),
        );
    };
    if !parsed.is_positive() {
        return refuse(invalid, format!("{label} must be greater than zero"));
    }
    Ok(parsed.scaled())
}

fn address(raw: &str, code: &str, label: &str) -> Result<String, Refusal> {
    let t = js_trim(raw);
    if !crate::inputs::is_address(&t.to_ascii_lowercase()) {
        return refuse(code, format!("{label} must be a 20-byte hex address"));
    }
    Ok(t.to_lowercase())
}

fn slippage_of(raw: Option<&str>, owner: Option<i64>) -> Result<i64, Refusal> {
    let unset = || {
        refuse(
            "dex.order.slippage_unset",
            "the slippage default is blank; none is assumed",
        )
    };
    if blank(raw) {
        return owner.map_or_else(unset, Ok);
    }
    let t = js_trim(raw.unwrap_or_default());
    if !(!t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())) {
        return refuse(
            "dex.order.slippage_invalid",
            "slippage is an integer number of basis points",
        );
    }
    let n = match t.parse::<f64>() {
        Ok(n) if n <= 10_000.0 => n,
        _ => {
            return refuse(
                "dex.order.slippage_invalid",
                "slippage is an integer from 0 to 10000 basis points",
            );
        }
    };
    if owner.is_none() {
        return unset();
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "an integer from 0 to 10000"
    )]
    Ok(n as i64)
}

/// `expiryOf`: the instant as `toISOString` writes it.
fn expiry_of(raw: Option<&str>, now: Instant) -> Result<(String, i64), Refusal> {
    if blank(raw) {
        return refuse(
            "dex.order.expiry_required",
            "a price order needs an expiry; none is preselected",
        );
    }
    let Some(at) = time::zod_datetime(js_trim(raw.unwrap_or_default()), true) else {
        return refuse(
            "dex.order.expiry_invalid",
            "expiry is an instant with a timezone offset",
        );
    };
    if at.0 <= now.0 {
        return refuse(
            "dex.order.expiry_invalid",
            "the expiry is not in the future",
        );
    }
    Ok((at.iso(), at.0))
}

fn variant_of(raw: &str) -> Result<String, Refusal> {
    let t = js_trim(raw);
    if !VARIANTS.contains(&t) {
        return refuse(
            "dex.order.bad_request",
            "variant is buy_above, buy_below, sell_above, or sell_below",
        );
    }
    Ok(t.to_owned())
}

fn signature_of(raw: Option<&str>) -> Result<String, Refusal> {
    if blank(raw) {
        return refuse(
            "dex.order.signature_required",
            "the order signature is blank",
        );
    }
    let t = js_trim(raw.unwrap_or_default());
    let hex = t
        .strip_prefix("0x")
        .is_some_and(|d| d.len() >= 130 && d.bytes().all(|b| b.is_ascii_hexdigit()));
    if !hex || !t.len().is_multiple_of(2) {
        return refuse(
            "dex.order.signature_invalid",
            "the order signature is hex, at least 65 bytes",
        );
    }
    Ok(t.to_owned())
}

/// `requirePrincipal`.
pub fn require_principal(principal: Option<&str>) -> Result<String, Refusal> {
    if blank(principal) {
        return refuse(
            "dex.order.principal_required",
            "a trigger order needs the edge-forwarded principal; this service does not issue a session",
        );
    }
    Ok(js_trim(principal.unwrap_or_default()).to_owned())
}

/// A checked order (`Draft`) with its warnings and the parts that are not connected.
pub struct Assessed {
    pub variant: String,
    pub maker: String,
    pub token_in: String,
    pub token_out: String,
    pub amount_in: i128,
    pub trigger_price: i128,
    pub min_out: i128,
    pub expiry: String,
    pub slippage_bps: i64,
    pub signature: String,
    pub order_hash: String,
    pub warnings: Vec<Json>,
    pub not_connected: Vec<Json>,
}

fn warning(code: &str, percentage: Option<String>, token: Option<&str>) -> Json {
    let mut f = vec![("code".to_owned(), Json::str(code))];
    if let Some(p) = percentage {
        f.push(("percentage".to_owned(), Json::str(p)));
    }
    if let Some(t) = token {
        f.push(("token".to_owned(), Json::str(t)));
    }
    Json::Object(f)
}

fn not_connected(code: &str, message: &str) -> Json {
    Json::obj([("code", Json::str(code)), ("message", Json::str(message))])
}

/// `assess(input, deps, now)`.
pub fn assess(input: &TriggerOrder, deps: &Deps, now: Instant) -> Result<Assessed, Refusal> {
    let t = &input.typed_order;
    let variant = variant_of(&t.variant)?;
    let maker = address(&t.maker, "dex.order.maker_invalid", "the maker")?;
    let token_in = address(&t.token_in, "dex.order.token_invalid", "tokenIn")?;
    let token_out = address(&t.token_out, "dex.order.token_invalid", "tokenOut")?;
    if token_in == token_out {
        return refuse(
            "dex.order.bad_request",
            "tokenIn and tokenOut are the same token",
        );
    }
    let amount_in = positive(
        &t.amount_in,
        "dex.order.amount_unset",
        "dex.order.amount_invalid",
        "the amount",
    )?;
    let trigger_price = positive(
        &t.trigger_price,
        "dex.order.trigger_unset",
        "dex.order.trigger_invalid",
        "the trigger price",
    )?;
    let min_out = positive(
        &t.min_out,
        "dex.order.min_out_unset",
        "dex.order.min_out_invalid",
        "minOut",
    )?;
    let (expiry, expiry_ms) = expiry_of(t.expiry.as_deref(), now)?;
    let signature = signature_of(input.signature.as_deref())?;
    let s = &deps.settings;
    let Some(min_size) = s.min_size else {
        return refuse(
            "dex.order.min_size_unset",
            "the minimum order size is blank; none is invented",
        );
    };
    let Some(restricted) = &s.restricted_tokens else {
        return refuse(
            "dex.order.restricted_list_unset",
            "the restricted-token list is blank; it is not treated as empty",
        );
    };
    let slippage_bps = slippage_of(t.slippage_bps.as_deref(), s.slippage_bps)?;
    if amount_in < min_size {
        return refuse(
            "dex.order.below_min_size",
            format!(
                "the amount {} is below the minimum {}",
                format_amount(Amount::from_scaled(amount_in)),
                format_amount(Amount::from_scaled(min_size))
            ),
        );
    }
    if restricted.contains(&token_in) || restricted.contains(&token_out) {
        return refuse(
            "dex.order.restricted_token",
            "this token is on the owner restricted list",
        );
    }
    let Some(warn_tokens) = &s.warn_tokens else {
        return refuse(
            "dex.order.warn_list_unset",
            "the warn-token list is blank; it is not treated as empty",
        );
    };
    let Some(domain) = &s.order_domain else {
        return refuse(
            "dex.order.domain_unset",
            "the order domain is blank; an unchecked signature is not stored",
        );
    };
    let order = PriceOrder {
        variant: &variant,
        maker: &maker,
        token_in: &token_in,
        token_out: &token_out,
        amount_in,
        trigger_price,
        min_out,
        expiry_ms,
        slippage_bps,
    };
    if recover_order_maker(domain, &order, &signature).as_deref() != Some(maker.as_str()) {
        return refuse(
            "dex.order.signature_invalid",
            "the signature does not recover to the maker for the published order domain",
        );
    }

    let mut warnings = Vec::new();
    if warn_tokens.contains(&token_in) {
        warnings.push(warning("dex.order.token_warned", None, Some("in")));
    }
    if warn_tokens.contains(&token_out) {
        warnings.push(warning("dex.order.token_warned", None, Some("out")));
    }
    let order_hash = book::price_order_hash(
        &variant,
        &maker,
        &token_in,
        &token_out,
        amount_in,
        trigger_price,
        min_out,
        &expiry,
        slippage_bps,
    );

    let mut nc = Vec::new();
    match deps.price.read(&token_in, &token_out, now) {
        PriceRead::Unwired => nc.push(not_connected("feed.market", FEED_UNWIRED_MESSAGE)),
        PriceRead::Disagree => warnings.push(warning("oracle_disagree", None, None)),
        PriceRead::Stale => warnings.push(warning("oracle_stale", None, None)),
        PriceRead::Ok { price, observed_at } => match s.oracle_max_age_ms {
            None => warnings.push(warning("dex.order.oracle_max_age_unset", None, None)),
            Some(max_age) => {
                let observed = time::v8_date_parse(&observed_at);
                match observed {
                    Some(o) if now.0 - o >= 0 && now.0 - o <= max_age => {
                        if trigger_reached(&variant, price, trigger_price) {
                            let distance = (price - trigger_price).abs();
                            warnings.push(warning(
                                "dex.order.would_fill_immediately",
                                Some(
                                    percent_string(distance, trigger_price)
                                        .map_err(internal_refusal)?,
                                ),
                                None,
                            ));
                        }
                    }
                    _ => warnings.push(warning("oracle_stale", None, None)),
                }
            }
        },
    }

    let reserved = deps
        .book
        .lock()
        .map(|b| b.reserved(&book::pool_key(&token_in, &token_out)))
        .unwrap_or(0);
    let quote = deps.fill.quote(&QuoteInput {
        order_hash: &order_hash,
        maker: &maker,
        token_in: &token_in,
        token_out: &token_out,
        amount_in,
        reserved,
    });
    match quote {
        FillQuote::Unwired => nc.push(not_connected("rail.crypto", RAIL_UNWIRED_MESSAGE)),
        FillQuote::Ok { take, out } if take > 0 && take <= amount_in => {
            let floor = min_out_for_fill(take, amount_in, min_out);
            if out < floor && floor > 0 {
                warnings.push(warning(
                    "dex.order.uneconomic",
                    Some(percent_string(floor - out, floor).map_err(internal_refusal)?),
                    None,
                ));
            }
        }
        _ => {}
    }

    Ok(Assessed {
        variant,
        maker,
        token_in,
        token_out,
        amount_in,
        trigger_price,
        min_out,
        expiry,
        slippage_bps,
        signature,
        order_hash,
        warnings,
        not_connected: nc,
    })
}

fn internal_refusal(message: String) -> Refusal {
    Refusal::internal(message)
}

/// `order.validate`.
pub fn validate(
    deps: &Deps,
    principal: Option<&str>,
    input: &TriggerOrder,
    now: Instant,
) -> Result<Json, Refusal> {
    require_principal(principal)?;
    let a = assess(input, deps, now)?;
    Ok(Json::Object(vec![
        ("ok".to_owned(), Json::Bool(true)),
        ("orderHash".to_owned(), Json::str(a.order_hash)),
        ("slippageBps".to_owned(), Json::int(a.slippage_bps)),
        ("warnings".to_owned(), Json::Array(a.warnings)),
        ("notConnected".to_owned(), Json::Array(a.not_connected)),
        (
            "sheet".to_owned(),
            Json::obj([
                ("rate", Json::str(RATE_COPY)),
                (
                    "minOut",
                    Json::str(format_amount(Amount::from_scaled(a.min_out))),
                ),
                ("resting", Json::str(RESTING_ORDER_COPY)),
            ]),
        ),
    ]))
}

fn lock(deps: &Deps) -> Result<std::sync::MutexGuard<'_, Book>, Refusal> {
    deps.book
        .lock()
        .map_err(|_| internal_refusal("the order book lock is poisoned".to_owned()))
}

fn store_failed(message: String) -> Refusal {
    internal_refusal(message)
}

/// `order.createTrigger`.
pub fn create(
    deps: &Deps,
    principal: Option<&str>,
    input: &TriggerOrder,
    now: Instant,
) -> Result<Json, Refusal> {
    let principal = require_principal(principal)?;
    let a = assess(input, deps, now)?;
    let mut book = lock(deps)?;
    let (view, replayed) = if book.has(&a.order_hash) {
        book.grant(&a.order_hash, &principal)
            .map_err(store_failed)?;
        (owned(&book, &a.order_hash, &principal)?, true)
    } else {
        let v = book
            .insert(NewOrder {
                order_hash: a.order_hash.clone(),
                principal_user_id: principal,
                variant: a.variant,
                maker: a.maker,
                token_in: a.token_in,
                token_out: a.token_out,
                amount_in: a.amount_in,
                trigger_price: a.trigger_price,
                min_out: a.min_out,
                expiry: a.expiry,
                slippage_bps: a.slippage_bps,
                signature: a.signature,
            })
            .map_err(store_failed)?;
        (v, false)
    };
    drop(book);
    let mut out = view;
    out.push(("warnings".to_owned(), Json::Array(a.warnings)));
    out.push(("notConnected".to_owned(), Json::Array(a.not_connected)));
    out.push(("replayed".to_owned(), Json::Bool(replayed)));
    Ok(Json::Object(out))
}

fn owned(book: &Book, hash: &str, principal: &str) -> Result<Vec<(String, Json)>, Refusal> {
    if !book.allows(hash, principal) {
        return refuse("dex.order.not_found", "no such order for this session");
    }
    match book.live(hash) {
        Some(row) => Ok(book::view(row)),
        None => refuse("dex.order.not_found", "no such order for this session"),
    }
}

/// `hashShape`.
fn hash_shape(raw: &str) -> Option<String> {
    let t = js_trim(raw).to_lowercase();
    let ok = t.len() == 66
        && t.starts_with("0x")
        && t.bytes()
            .skip(2)
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase());
    ok.then_some(t)
}

/// `order.get`.
pub fn get(deps: &Deps, principal: Option<&str>, order_hash: &str) -> Result<Json, Refusal> {
    let principal = require_principal(principal)?;
    let Some(hash) = hash_shape(order_hash) else {
        return refuse("dex.order.bad_request", "orderHash is not a 32-byte hex id");
    };
    let book = lock(deps)?;
    Ok(Json::Object(owned(&book, &hash, &principal)?))
}

/// `order.attempts`.
pub fn attempts(deps: &Deps, principal: Option<&str>, order_hash: &str) -> Result<Json, Refusal> {
    let principal = require_principal(principal)?;
    let Some(hash) = hash_shape(order_hash) else {
        return refuse("dex.order.bad_request", "orderHash is not a 32-byte hex id");
    };
    let book = lock(deps)?;
    owned(&book, &hash, &principal)?;
    let list = book
        .attempts(&hash)
        .iter()
        .map(book::Attempt::json)
        .collect();
    Ok(Json::obj([
        ("orderHash", Json::str(hash)),
        ("attempts", Json::Array(list)),
    ]))
}
