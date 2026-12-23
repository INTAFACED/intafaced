#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

// What the open Cards page reads: the assets a card pays from, the order a person saved, and their cashback tier.
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, Opts, call, count, kit, row, text};
use service_kit::json::Json;
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::{CashbackRates, PartnerTerms, sim_partner_for};
use svc_bank::cards::{RankTier, Settings};
use svc_bank::errors::Refusal;
use svc_bank::partner::refuse;

fn strings(l: &[&str]) -> Vec<String> {
    l.iter().map(|s| (*s).to_owned()).collect()
}

fn partner(balances: &str) -> PartnerTerms {
    let json = format!(
        r#"{{"custodyMode":"partner_holds","spendFrom":["USDC","BTC","USD"],"lossLiability":null,"reserve":null,"funder":null,"balances":{balances},"programmeFigures":null,"figuresAsOf":null,"fundingAssetId":null,"fundingOffers":null}}"#
    );
    sim_partner_for(Some(&json), Some("test"), None).unwrap()
}

fn offering(issuer: Issuer, spend_assets: Option<&[&str]>) -> Option<Kit> {
    kit(Opts {
        issuer,
        settings: Settings {
            spend_assets: spend_assets.map(strings),
            ..Settings::default()
        },
        ..Opts::default()
    })
}

fn three_assets() -> Option<Kit> {
    offering(
        Issuer::Sim(Box::new(partner(r#"{"USDC":"30"}"#))),
        Some(&["USDC", "BTC", "USD"]),
    )
}

fn arr(j: &Json, key: &str) -> Vec<Json> {
    match j.get(key) {
        Some(Json::Array(a)) => a.clone(),
        _ => panic!("no list {key}: {}", j.compact()),
    }
}

fn order(assets: &[&str]) -> Json {
    Json::obj([(
        "assetIds",
        Json::Array(assets.iter().map(|a| Json::str(*a)).collect()),
    )])
}

fn save(k: &Kit, assets: &[&str]) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.setPayFromOrder", &order(assets))
}

fn pay_from(k: &Kit) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.payFrom", &Json::Null)
}

fn cashback(k: &Kit) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.cashback", &Json::Null)
}

const SAVED: &str = "SELECT count(*) FROM bank.card_pay_from_orders";

#[test]
fn an_asset_the_partner_map_leaves_out_reads_not_known_not_0() {
    let Some(k) = three_assets() else { return };
    let view = pay_from(&k).ok();
    let read: Vec<[String; 3]> = arr(&view, "assets")
        .iter()
        .map(|a| {
            [
                text(a, "assetId"),
                text(a, "partnerBalance"),
                text(a, "rate"),
            ]
        })
        .collect();
    assert_eq!(read[0], ["USDC", "30", "null"].map(str::to_owned));
    assert_eq!(read[1], ["BTC", "null", "null"].map(str::to_owned));
}

#[test]
fn saves_the_order_and_reads_it_back_saving_it_again_changes_nothing() {
    let Some(k) = three_assets() else { return };
    let at = || row(&k, "SELECT updated_at::text FROM bank.card_pay_from_orders");
    let saved = save(&k, &["USDC", "BTC", "USD"]).ok();
    assert_eq!(text(&saved, "order"), r#"["USDC","BTC","USD"]"#);
    let first = at();
    save(&k, &["USDC", "BTC", "USD"]).ok();
    assert_eq!(at(), first);
    save(&k, &["BTC", "USDC"]).ok();
    assert_eq!(text(&pay_from(&k).ok(), "order"), r#"["BTC","USDC"]"#);
}

#[test]
fn refuses_an_order_naming_an_asset_the_partner_cannot_spend_from_twice_or_none_and_saves_nothing()
{
    let Some(k) = three_assets() else { return };
    assert_eq!(
        save(&k, &["USDC", "USDT"]).code(),
        "bank.card_pay_from_not_offered"
    );
    assert_eq!(
        save(&k, &["USDC", "USDC"]).code(),
        "bank.card_pay_from_order_invalid"
    );
    assert_eq!(save(&k, &[]).code(), "BAD_REQUEST");
    assert_eq!(count(&k, SAVED), 0);
}

#[test]
fn without_an_issuer_a_live_simulator_or_the_owners_list_the_page_gets_the_reason_by_name() {
    for (issuer, code) in [
        (Issuer::None, "bank.no_card_issuer"),
        (
            Issuer::for_setting("card-sim", true, partner("null")),
            "bank.card_sim_not_live",
        ),
        (
            Issuer::Sim(Box::new(PartnerTerms::nothing_reported())),
            "bank.card_spend_assets_unset",
        ),
    ] {
        let Some(k) = offering(issuer, None) else {
            return;
        };
        assert_eq!(pay_from(&k).code(), code);
        assert_eq!(count(&k, SAVED), 0);
    }
}

struct Ranks(Option<&'static str>);

impl RankTier for Ranks {
    fn card_tier_of(&self, _: &str) -> Result<String, Refusal> {
        self.0
            .map(str::to_owned)
            .ok_or_else(|| refuse("bank.rank_unavailable", "identity did not answer"))
    }
}

fn tiers(rank: Option<&'static str>, published: bool) -> Option<Kit> {
    kit(Opts {
        rank: Box::new(Ranks(rank)),
        settings: Settings {
            cashback_rates: published.then(|| CashbackRates {
                asset_id: "IFC".to_owned(),
                rates: vec![("none".to_owned(), 100), ("metal".to_owned(), 200)],
            }),
            ..Settings::default()
        },
        ..Opts::default()
    })
}

#[test]
fn cashback_reads_the_persons_own_tier_and_refuses_by_name_without_rates_or_a_tier() {
    let Some(k) = tiers(Some("metal"), true) else {
        return;
    };
    let read = cashback(&k).ok();
    assert_eq!(
        ["tier", "rateBps", "assetId", "paying", "rates"].map(|f| text(&read, f)),
        [
            "metal",
            "200",
            "IFC",
            "false",
            r#"[{"tier":"none","bps":100},{"tier":"metal","bps":200}]"#
        ]
        .map(str::to_owned)
    );
    let unpublished = tiers(Some("obsidian"), true).unwrap();
    assert_eq!(text(&cashback(&unpublished).ok(), "rateBps"), "null");
    let no_rates = tiers(Some("none"), false).unwrap();
    assert_eq!(cashback(&no_rates).code(), "bank.cashback_rate_unset");
    let no_answer = tiers(None, true).unwrap();
    assert_eq!(cashback(&no_answer).code(), "bank.rank_unavailable");
}
