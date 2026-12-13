use service_kit::schema::{Refiner, Value};

pub struct AgentsRefines;

impl Refiner for AgentsRefines {
    fn refine(&self, id: &str, value: &Value) -> Result<bool, String> {
        match id {
            "at_most_eight_keys" => Ok(match value {
                Value::Object(o) => o.len() <= 8,
                _ => true,
            }),
            other => Err(format!("no refine named {other}")),
        }
    }
}
