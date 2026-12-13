use service_kit::json::{Json, js_number_string};

#[derive(Debug, Clone, PartialEq)]
pub struct JournalCommand(pub Json);

#[derive(Debug, Clone, PartialEq)]
pub struct JournalRecord(pub Json);

impl JournalCommand {
    pub fn with_seq(&self, seq: usize) -> JournalRecord {
        let seq = Json::int(i64::try_from(seq).unwrap_or(i64::MAX));
        let mut fields = match &self.0 {
            Json::Object(fields) => fields.clone(),
            _ => Vec::new(),
        };
        match fields.iter_mut().find(|(k, _)| k == "seq") {
            Some((_, v)) => *v = seq,
            None => fields.push(("seq".to_owned(), seq)),
        }
        JournalRecord(Json::Object(fields))
    }
}

impl JournalRecord {
    pub fn field(&self, key: &str) -> Option<&Json> {
        prop(Some(&self.0), key)
    }

    pub fn kind(&self) -> Option<&str> {
        match self.field("kind") {
            Some(Json::String(kind)) => Some(kind),
            _ => None,
        }
    }

    pub fn seq(&self) -> Option<i64> {
        self.field("seq").and_then(whole)
    }
}

pub fn prop<'a>(value: Option<&'a Json>, key: &str) -> Option<&'a Json> {
    match value {
        Some(Json::Object(fields)) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
        _ => None,
    }
}

pub fn truthy(value: Option<&Json>) -> bool {
    match value {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(Json::String(s)) => !s.is_empty(),
        Some(Json::Array(_) | Json::Object(_)) => true,
    }
}

pub fn is_true(value: Option<&Json>) -> bool {
    matches!(value, Some(Json::Bool(true)))
}

pub fn nullish(value: Option<&Json>) -> bool {
    matches!(value, None | Some(Json::Null))
}

pub fn is_str(value: Option<&Json>, text: &str) -> bool {
    matches!(value, Some(Json::String(s)) if s == text)
}

pub fn whole(value: &Json) -> Option<i64> {
    const EXACT: f64 = 9_007_199_254_740_992.0;
    match value {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a whole number below 2^53 converts exactly"
        )]
        Json::Number(n) if n.fract() == 0.0 && n.abs() < EXACT => Some(*n as i64),
        _ => None,
    }
}

pub fn js_string(value: Option<&Json>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Json::Null) => "null".to_owned(),
        Some(Json::Bool(b)) => b.to_string(),
        Some(Json::Number(n)) => js_number_string(*n),
        Some(Json::String(s)) => s.clone(),
        Some(Json::Array(items)) => items
            .iter()
            .map(|item| match item {
                Json::Null => String::new(),
                other => js_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Json::Object(_)) => "[object Object]".to_owned(),
    }
}
