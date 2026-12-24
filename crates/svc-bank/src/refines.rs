use service_kit::schema::{Refiner, Value};

pub struct BankRefines;

fn business_profile(s: &str) -> bool {
    let Some(id) = s.strip_prefix("business:") else {
        return false;
    };
    let groups: Vec<&str> = id.split('-').collect();
    groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(g, n)| {
            g.len() == n
                && g.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

impl Refiner for BankRefines {
    fn refine(&self, id: &str, value: &Value) -> Result<bool, String> {
        match id {
            "account_profile" => {
                Ok(matches!(value, Value::String(s) if s == "personal" || business_profile(s)))
            }
            "no_control_characters" => Ok(match value {
                Value::String(s) => !s.chars().any(|c| u32::from(c) <= 0x1f),
                other => !other.js_string().chars().any(|c| u32::from(c) <= 0x1f),
            }),
            "note_or_report" => Ok(!matches!(value.get("text"), Value::Undefined)
                || !matches!(value.get("reportDescription"), Value::Undefined)),
            "some_nonzero_digit" => Ok(value
                .js_string()
                .bytes()
                .any(|c| (b'1'..=b'9').contains(&c))),
            other => Err(format!("no refine named {other}")),
        }
    }
}
