//! Limit orders (`order/limit-order.ts`, D-limit-dca-01). Edge forwards the wallet session; this process issues no nonce,
//! holds no key and stores nothing. A blank price, size or window refuses; a complete order is still not placed
//! (`dex.order.not_placed`): a resolved call would look like an order this service did not place.

use service_kit::money::{js_trim, parse_amount};
use service_kit::time::{self, Instant};

use crate::error::Refusal;
use crate::inputs::{LimitOrder, Window};

const SYMBOL_MAX: usize = 64;

fn status(code: &str) -> &'static str {
    match code {
        "dex.order.principal_required" => "UNAUTHORIZED",
        "dex.order.not_placed" => "SERVICE_UNAVAILABLE",
        c if c.ends_with("_invalid") => "BAD_REQUEST",
        _ => "PRECONDITION_FAILED",
    }
}

fn refuse<T>(code: &str, message: &str) -> Result<T, Refusal> {
    Err(Refusal::new(status(code), code, message))
}

fn blank(v: Option<&str>) -> bool {
    v.is_none_or(|s| js_trim(s).is_empty())
}

fn positive_amount(raw: &str, unset: &str, invalid: &str, label: &str) -> Result<(), Refusal> {
    let t = js_trim(raw);
    if t.is_empty() {
        return refuse(unset, &format!("{label} is blank; it is not filled in"));
    }
    let Ok(parsed) = parse_amount(t) else {
        return refuse(
            invalid,
            &format!("{label} must be a decimal string with at most 18 decimal places"),
        );
    };
    if !parsed.is_positive() {
        return refuse(
            invalid,
            &format!(
                "{label} must be greater than zero; zero is not a price or a size this door invents"
            ),
        );
    }
    Ok(())
}

fn window_bounds(window: Option<&Window>, now: Instant) -> Result<(), Refusal> {
    const UNSET: &str = "dex.order.window_unset";
    const INVALID: &str = "dex.order.window_invalid";
    let (starts, ends) = match window {
        None => return refuse(UNSET, "the limit window is blank; no duration is assumed"),
        Some(Window::Text(s)) => {
            if js_trim(s).is_empty() {
                return refuse(UNSET, "the limit window is blank; no duration is assumed");
            }
            return refuse(
                INVALID,
                "the limit window is startsAt and endsAt, not a duration",
            );
        }
        Some(Window::Bounds { starts_at, ends_at }) => (starts_at.as_deref(), ends_at.as_deref()),
    };
    let (Some(starts), Some(ends)) = (
        starts.filter(|s| !blank(Some(s))),
        ends.filter(|s| !blank(Some(s))),
    ) else {
        return refuse(
            UNSET,
            "the limit window needs both bounds; neither is filled in",
        );
    };
    let (Some(start), Some(end)) = (
        time::zod_datetime(js_trim(starts), true),
        time::zod_datetime(js_trim(ends), true),
    ) else {
        return refuse(
            INVALID,
            "each window bound is an instant with a timezone offset",
        );
    };
    if end.0 <= start.0 {
        return refuse(INVALID, "the window ends before it starts");
    }
    if end.0 <= now.0 {
        return refuse(INVALID, "the window has already ended");
    }
    Ok(())
}

/// `placeLimitOrder`: checks the principal and the order, then refuses placement. Never `Ok`.
pub fn place(principal: Option<&str>, input: &LimitOrder, now: Instant) -> Refusal {
    match check(principal, input, now) {
        Err(r) => r,
        Ok(()) => Refusal::new(
            status("dex.order.not_placed"),
            "dex.order.not_placed",
            "svc-dex does not place the order, store it, or call another service",
        ),
    }
}

fn check(principal: Option<&str>, input: &LimitOrder, now: Instant) -> Result<(), Refusal> {
    if blank(principal) {
        return refuse(
            "dex.order.principal_required",
            "a limit order needs the edge-forwarded principal; this service does not issue a session",
        );
    }
    let symbol = js_trim(&input.symbol);
    if symbol.is_empty() {
        return refuse("dex.order.symbol_unset", "the market symbol is blank");
    }
    if symbol.encode_utf16().count() > SYMBOL_MAX {
        return refuse(
            "dex.order.symbol_invalid",
            "the market symbol is longer than 64 characters",
        );
    }
    if blank(input.price.as_deref()) {
        return refuse(
            "dex.order.price_unset",
            "the limit price is blank; no price is invented",
        );
    }
    if blank(input.size.as_deref()) {
        return refuse(
            "dex.order.size_unset",
            "the size is blank; no size is invented",
        );
    }
    positive_amount(
        input.price.as_deref().unwrap_or_default(),
        "dex.order.price_unset",
        "dex.order.price_invalid",
        "the limit price",
    )?;
    positive_amount(
        input.size.as_deref().unwrap_or_default(),
        "dex.order.size_unset",
        "dex.order.size_invalid",
        "the size",
    )?;
    window_bounds(input.window.as_ref(), now)
}
