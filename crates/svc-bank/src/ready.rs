use service_kit::json::Json;

use crate::env::BankEnv;

pub fn card_programme(setting: &str) -> Json {
    let (id, display) = match setting {
        "card-sim" => ("card-sim", "Simulated card (no card programme)"),
        _ => ("none", "No card programme"),
    };
    Json::obj([
        ("id", Json::str(id)),
        ("simulated", Json::Bool(true)),
        ("displayName", Json::str(display)),
    ])
}

pub fn body(env: &BankEnv) -> Json {
    let flag = |k: &str| Json::Bool(env.flag(k).unwrap_or(false));
    Json::obj([
        ("ready", Json::Bool(true)),
        ("scheduledTransfers", flag("SCHEDULED_TRANSFERS_ENABLED")),
        ("autoInvest", flag("AUTO_INVEST_ENABLED")),
        ("cards", flag("BANK_CARDS_ENABLED")),
        (
            "cardProgramme",
            card_programme(env.str("BANK_CARD_ISSUER").unwrap_or("none")),
        ),
    ])
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
}
