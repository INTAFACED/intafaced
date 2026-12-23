use std::cmp::Ordering;

use service_kit::json::js_number_string;
use service_kit::time::v8_date_parse;

pub fn to_fixed(x: f64, digits: usize) -> String {
    if !x.is_finite() || x.abs() >= 1e21 {
        return js_number_string(x);
    }
    let negative = x < 0.0;
    let exact = format!("{:.1100}", x.abs());
    let (whole, frac) = exact.split_once('.').unwrap_or((exact.as_str(), ""));
    let mut kept: Vec<u8> = whole.bytes().chain(frac.bytes().take(digits)).collect();
    if frac.as_bytes().get(digits).is_some_and(|d| *d >= b'5') {
        let mut i = kept.len();
        loop {
            if i == 0 {
                kept.insert(0, b'1');
                break;
            }
            i -= 1;
            match kept.get_mut(i) {
                Some(d) if *d == b'9' => *d = b'0',
                Some(d) => {
                    *d += 1;
                    break;
                }
                None => break,
            }
        }
    }
    let split = kept.len() - digits;
    let text = String::from_utf8(kept).unwrap_or_default();
    let body = if digits == 0 {
        text
    } else {
        format!("{}.{}", &text[..split], &text[split..])
    };
    if negative { format!("-{body}") } else { body }
}

pub fn locale_compare(a: &str, b: &str) -> Ordering {
    const ORDER: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ";
    fn primary(c: char) -> (usize, char) {
        let folded = c.to_ascii_lowercase();
        match ORDER.find(folded) {
            Some(at) if c.is_ascii() => (at, '\0'),
            _ => (ORDER.len(), c),
        }
    }
    a.chars()
        .map(primary)
        .cmp(b.chars().map(primary))
        .then_with(|| {
            a.chars()
                .map(|c| !c.is_ascii_lowercase())
                .cmp(b.chars().map(|c| !c.is_ascii_lowercase()))
        })
}

pub fn date_parse(text: &str) -> Option<i64> {
    v8_date_parse(text)
}

#[expect(
    clippy::cast_precision_loss,
    reason = "the TypeScript subtracts doubles; times within ±8.64e15 are exact"
)]
pub fn is_fresh(as_of: &str, max_age_ms: f64, now_ms: i64) -> bool {
    let Some(t) = date_parse(as_of) else {
        return false;
    };
    let age = (now_ms - t) as f64;
    age <= max_age_ms && age >= 0.0
}

#[expect(
    clippy::float_arithmetic,
    reason = "a whole number from a double, as JavaScript rounds it; never money"
)]
pub fn math_round(n: f64) -> f64 {
    let f = n.floor();
    if n - f >= 0.5 { f + 1.0 } else { f }
}
