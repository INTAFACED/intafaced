pub mod csv;
pub mod router;
pub mod service;

pub const MAX_BULK_FILE_BYTES: usize = 262_144;
pub const MAX_BULK_LINES: i64 = 500;
pub const MAX_BATCH_INVOICES: usize = 50;
pub const MAX_PAYROLL_MEMBERS: usize = 50;

pub fn bulk_pay_key(run_id: &str) -> String {
    format!("bank.business.bulk-pay:{run_id}")
}

pub fn contractor_batch_key(batch_id: &str) -> String {
    format!("bank.business.contractor-batch:{batch_id}")
}

pub fn crypto_payroll_key(payroll_id: &str, period: &str) -> String {
    format!("bank.business.crypto-payroll:{payroll_id}:{period}")
}

pub fn js_trim(s: &str) -> &str {
    service_kit::money::js_trim(s)
}

pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

pub fn js_slice(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if used + w > n {
            if used < n {
                out.push('\u{fffd}');
            }
            break;
        }
        used += w;
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_slice_counts_code_units() {
        assert_eq!(js_slice("abc", 2), "ab");
        assert_eq!(js_slice("a😀b", 2), "a\u{fffd}");
        assert_eq!(js_slice("a😀b", 3), "a😀");
        assert_eq!(js_len("a😀"), 3);
    }
}
