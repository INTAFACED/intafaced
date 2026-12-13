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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_fixed_rounds_the_exact_value_as_v8_does() {
        assert_eq!(to_fixed(1.005, 2), "1.00");
        assert_eq!(to_fixed(0.5, 0), "1");
        assert_eq!(to_fixed(2.5, 0), "3");
        assert_eq!(to_fixed(0.0, 6), "0.000000");
        assert_eq!(to_fixed(123.456_789_5, 6), "123.456789");
        assert_eq!(to_fixed(-1.5, 0), "-2");
        assert_eq!(to_fixed(1e21, 2), "1e+21");
    }

    #[test]
    fn locale_compare_puts_digits_before_letters_and_lower_case_first() {
        assert_eq!(locale_compare("btc-usdt", "eth-usdt"), Ordering::Less);
        assert_eq!(locale_compare("a", "A"), Ordering::Less);
        assert_eq!(locale_compare("1", "a"), Ordering::Less);
        assert_eq!(locale_compare("a-b", "ab"), Ordering::Less);
        assert_eq!(locale_compare("x", "x"), Ordering::Equal);
    }

    #[test]
    fn math_round_takes_a_half_up() {
        assert!((math_round(2.5) - 3.0).abs() < f64::EPSILON);
        assert!((math_round(-2.5) + 2.0).abs() < f64::EPSILON);
        assert!((math_round(-2.6) + 3.0).abs() < f64::EPSILON);
    }
}
