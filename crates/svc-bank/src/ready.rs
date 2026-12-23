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

pub fn usable_trade_convert_url(url: Option<&str>) -> bool {
    let Some(url) = url.filter(|u| !u.is_empty()) else {
        return false;
    };
    url::Url::parse(url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https") && u.host_str().is_some_and(|h| !h.is_empty())
    })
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
            "autoInvestConvertWired",
            Json::Bool(usable_trade_convert_url(env.str("TRADE_URL"))),
        ),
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
                r#""autoInvestConvertWired":true,"#,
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

    #[test]
    fn only_an_http_url_with_a_host_wires_the_convert_port() {
        assert!(usable_trade_convert_url(Some("http://svc-trade:4004")));
        assert!(usable_trade_convert_url(Some("https://trade.example")));
        assert!(!usable_trade_convert_url(None));
        assert!(!usable_trade_convert_url(Some("")));
        assert!(!usable_trade_convert_url(Some("ftp://trade.example")));
        assert!(!usable_trade_convert_url(Some("not a url")));
    }
}
