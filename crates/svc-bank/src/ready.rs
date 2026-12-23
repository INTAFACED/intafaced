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
        ("interestAccrual", flag("INTEREST_ACCRUAL_ENABLED")),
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
    use super::*;

    fn env(extra: &[(&str, &str)]) -> BankEnv {
        crate::env::test_env(extra)
    }

    #[test]
    fn the_default_deploy_has_no_card_programme_and_says_it_is_simulated() {
        assert_eq!(
            body(&env(&[])).compact(),
            concat!(
                r#"{"ready":true,"scheduledTransfers":true,"interestAccrual":true,"autoInvest":true,"cards":true,"#,
                r#""cardProgramme":{"id":"none","simulated":true,"displayName":"No card programme"}}"#
            )
        );
    }

    #[test]
    fn the_simulator_is_named_as_a_simulator() {
        let b = body(&env(&[("BANK_CARD_ISSUER", "card-sim")]));
        assert_eq!(
            b.get("cardProgramme").unwrap().compact(),
            r#"{"id":"card-sim","simulated":true,"displayName":"Simulated card (no card programme)"}"#
        );
    }
}
