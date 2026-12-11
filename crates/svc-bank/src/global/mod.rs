pub mod holds;
pub mod ports;
pub mod refusals;
pub mod router;
pub mod rules;
pub mod send;
pub mod sim;

use service_kit::money::js_trim;
use service_kit::time::Instant;

use crate::db::Store;
use crate::errors::Refusal;
use crate::spaces::ports::Ledger;

#[derive(Debug, Clone, Default)]
pub struct Settings {
    pub send_field_rules: Option<String>,
    pub payee_controls: Option<String>,
    pub exchange_allowance: Option<String>,
    pub proof_limits: Option<String>,
    pub hold_cancel_hours: Option<String>,
    pub refund_fee: Option<String>,
    pub receipt_secret: Option<String>,
}

pub struct Wiring {
    pub ports: Box<dyn ports::GlobalPorts>,
    pub settings: Settings,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            ports: Box::new(ports::EmptyPorts),
            settings: Settings::default(),
        }
    }
}

pub struct Deps<'a> {
    pub store: &'a Store,
    pub ledger: &'a dyn Ledger,
    pub custody_layer: &'a str,
    pub w: &'a Wiring,
    pub now: Instant,
}

pub(crate) fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

pub(crate) fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

pub(crate) fn require_text(value: &str, max: usize) -> Result<String, Refusal> {
    let t = js_trim(value);
    if t.is_empty() || units(t) > max {
        return Err(refusals::refuse("bank.personal_pay_request_invalid"));
    }
    Ok(t.to_owned())
}

pub(crate) fn uuid() -> Result<String, Refusal> {
    service_kit::approvals::random_uuid().map_err(Refusal::Other)
}

pub(crate) fn one_line(value: Option<&str>) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in value.unwrap_or("").chars() {
        if c.is_control() || c == '\u{2028}' || c == '\u{2029}' {
            if !gap {
                out.push(' ');
            }
            gap = true;
        } else {
            out.push(c);
            gap = false;
        }
    }
    js_trim(&out).to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_line_folds_controls_and_separators_into_one_space() {
        assert_eq!(one_line(Some(" a\r\n\u{2028}b\u{7}c ")), "a b c");
        assert_eq!(one_line(None), "");
        assert_eq!(one_line(Some("\u{85}x")), "x");
    }
}
