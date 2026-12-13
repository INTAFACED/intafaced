use std::collections::BTreeMap;
use std::sync::OnceLock;

use service_kit::json::{self, Json};
use service_kit::schema::{self, Issue, Outcome, Schema, Value};

use crate::refines::AcademyRefines;

pub const SCHEMAS_JSON: &str = include_str!("schemas.json");

struct Inputs {
    schema: Schema,
    roots: BTreeMap<String, usize>,
}

fn load() -> Result<Inputs, String> {
    let doc = json::parse(SCHEMAS_JSON).map_err(|e| e.message)?;
    let schema = Schema::from_json(&doc)?;
    let Some(Json::Object(inputs)) = doc.get("inputs") else {
        return Err("schemas.json: no inputs".to_owned());
    };
    let mut roots = BTreeMap::new();
    for (path, id) in inputs {
        let Json::Number(n) = id else {
            return Err(format!("schemas.json: {path} names no part"));
        };
        let id = format!("{n}")
            .parse::<usize>()
            .map_err(|e| format!("schemas.json: {path}: {e}"))?;
        roots.insert(path.clone(), id);
    }
    Ok(Inputs { schema, roots })
}

fn inputs() -> Result<&'static Inputs, String> {
    static INPUTS: OnceLock<Result<Inputs, String>> = OnceLock::new();
    INPUTS.get_or_init(load).as_ref().map_err(Clone::clone)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Refused {
    Issues(Vec<Issue>),
    Thrown(String),
}

impl Refused {
    pub fn message(&self) -> String {
        match self {
            Refused::Issues(i) => schema::message(i),
            Refused::Thrown(m) => m.clone(),
        }
    }
}

pub fn parse(path: &str, input: Option<&Json>) -> Result<Result<Value, Refused>, String> {
    let inputs = inputs()?;
    let value = input.map_or(Value::Undefined, Value::from_json);
    let Some(root) = inputs.roots.get(path) else {
        return Ok(Ok(value));
    };
    Ok(match inputs.schema.parse(*root, value, &AcademyRefines) {
        Ok(Outcome::Ok(v)) => Ok(v),
        Ok(Outcome::Issues(i)) => Err(Refused::Issues(i)),
        Err(t) => Err(Refused::Thrown(t.0)),
    })
}

pub fn field_part(path: &str, key: &str) -> Result<Option<usize>, String> {
    let inputs = inputs()?;
    let Some(root) = inputs.roots.get(path) else {
        return Ok(None);
    };
    let doc = json::parse(SCHEMAS_JSON).map_err(|e| e.message)?;
    let Some(Json::Array(nodes)) = doc.get("nodes") else {
        return Ok(None);
    };
    let Some(Json::Array(shape)) = nodes.get(*root).and_then(|n| n.get("shape")) else {
        return Ok(None);
    };
    Ok(shape.iter().find_map(|f| match f {
        Json::Array(kv) => match (kv.first(), kv.get(1)) {
            (Some(Json::String(k)), Some(Json::Number(n))) if k == key => {
                format!("{n}").parse().ok()
            }
            _ => None,
        },
        _ => None,
    }))
}

pub fn parse_part(part: usize, value: Value) -> Result<Result<Value, Refused>, String> {
    Ok(match inputs()?.schema.parse(part, value, &AcademyRefines) {
        Ok(Outcome::Ok(v)) => Ok(v),
        Ok(Outcome::Issues(i)) => Err(Refused::Issues(i)),
        Err(t) => Err(Refused::Thrown(t.0)),
    })
}

pub fn element_part(part: usize) -> Result<Option<usize>, String> {
    let doc = json::parse(SCHEMAS_JSON).map_err(|e| e.message)?;
    let Some(Json::Array(nodes)) = doc.get("nodes") else {
        return Ok(None);
    };
    Ok(match nodes.get(part).and_then(|n| n.get("el")) {
        Some(Json::Number(n)) => format!("{n}").parse().ok(),
        _ => None,
    })
}
