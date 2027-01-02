use std::collections::BTreeMap;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use service_kit::edge::{EdgeKey, MIN_SECRET_LENGTH};
use service_kit::http::{Fetch, UreqFetch};
use service_kit::json::Json;
use service_kit::nats::{JetStream, stream_config};
use service_kit::s2s::{CallSigner, parse_keyring, s2s_from_env, system_seconds};
use service_kit::s2s_verify::{BodyBind, ServiceVerifier};
use service_kit::server::{self, App};
use service_kit::telemetry::{Logger, Telemetry};

use svc_bank::automations;
use svc_bank::cards;
use svc_bank::db::{self, Store};
use svc_bank::door::{BankDoor, DoorConfig, ServiceAuth, system_now};
use svc_bank::earn;
use svc_bank::env::{self, BankEnv, DEFAULT_PORT};
use svc_bank::kyc_gates;
use svc_bank::migrate;
use svc_bank::partner::custody::LedgerFreeze;
use svc_bank::partner::day::MoneyHttp;
use svc_bank::partner::journal::{Postgres, SinceBlock};
use svc_bank::partner::router::Wiring;
use svc_bank::partner::{TestPartner, cash_leg, pay_in};
use svc_bank::ramps;
use svc_bank::ready;
use svc_bank::recovery::{self, AdvisoryLock, RecoveryCounts};
use svc_bank::spaces;
use svc_bank::spaces::ports::{DirectoryHttp, LedgerHttp, Lookups, NoDirectory};
use svc_bank::test_age;
use svc_bank::timers::{self, Timer};
use svc_bank::transfers;
use svc_bank::transfers::ports::{IdentityHttp, JetStreamBus, NoIdentity};

fn process_env() -> BTreeMap<String, String> {
    std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect()
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let out = if args.first().map(String::as_str) == Some("migrate") {
        let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| migrate::DEFAULT_URL.to_owned());
        migrate::run(&url, &mut std::io::stdout())
    } else {
        run()
    };
    match out {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

type Job<'a> = Box<dyn Fn() -> Result<(), String> + Sync + 'a>;

fn jobs<'a>(door: &'a BankDoor, env: &'a BankEnv) -> Vec<(&'static str, Job<'a>)> {
    let mut out: Vec<(&'static str, Job<'a>)> = Vec::new();
    if timers::till_enabled(env) || timers::retire_till(env) {
        out.push((
            "Test till",
            Box::new(move || {
                door.run_till_jobs()
                    .map_err(|_| "The till will check the receipt again.".to_owned())
            }),
        ));
    }
    if timers::receipts_only(env) {
        out.push((
            "Card receipts",
            Box::new(move || {
                door.recover_card_receipts()
                    .map_err(|_| "The bank will check card receipts again.".to_owned())
            }),
        ));
    }
    if timers::bank_enabled(env) {
        out.push((
            "Test bank transfers",
            Box::new(move || {
                door.run_bank_orders()
                    .map_err(|_| "A test bank transfer needs another check.".to_owned())
            }),
        ));
    }
    out.push((
        "Shops switched off",
        Box::new(move || {
            door.end_alarms_of_closed_shops()
                .map_err(|_| "An alarm about shops that are switched off still rings.".to_owned())
        }),
    ));
    if timers::weekly_enabled(env) {
        out.push((
            "Dated bills",
            Box::new(move || {
                door.automations_deps(door.now(), |d| {
                    automations::pay_yourself::bills::run(d)
                        .map_err(|_| "Some bills need another look.".to_owned())
                })
            }),
        ));
        out.push((
            "Weekly earnings",
            Box::new(move || {
                door.automations_deps(door.now(), |d| {
                    automations::pay_yourself::run_weekly(d)
                        .map_err(|_| "The weekly proposals could not be prepared.".to_owned())
                })
            }),
        ));
    }
    let wiring = door.partner();
    if timers::shared_day_enabled(env)
        && let Some(partner) = wiring.partner.as_ref()
    {
        out.push((
            "Shared daily amount",
            Box::new(move || {
                partner
                    .retry_shared_day(door.now())
                    .map_err(|_| "The daily amount will be checked again.".to_owned())
            }),
        ));
    }
    if let (Some(partner), Some(rail)) = (wiring.partner.as_ref(), wiring.pay_in.as_ref()) {
        out.push((
            "TEST pay-in chain poll",
            Box::new(move || rail.poll(partner, || door.now())),
        ));
    }
    out
}

/// Who we are to one other service.
fn signs_for(env: &BankEnv, audience: &str) -> Result<CallSigner, String> {
    let s2s = s2s_from_env(
        env.str("S2S_AUTH_MODE").unwrap_or("off"),
        env.str("S2S_KEYRING"),
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keyed = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    let secret = env.str("INTERNAL_SERVICE_SECRET").unwrap_or_default();
    Ok(CallSigner::new("svc-bank", audience, secret, keyed))
}

fn partner_wiring(env: &BankEnv) -> Result<Wiring, String> {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    svc_bank::partner::set_label(env.str("BANK_TEST_PARTNER_LABEL"));
    let partner = TestPartner::for_setting(
        env.str("BANK_TEST_PARTNER").unwrap_or("off"),
        raw("APP_ENV"),
        raw("NODE_ENV"),
    )?;
    // One connection of its own: a move waits for its row, and nobody else's work.
    let partner = match partner {
        Some(p) => match db::open(
            env.str("DATABASE_URL").unwrap_or_default(),
            env.str("SERVICE_NAME").unwrap_or_default(),
            1,
            env.flag("DATABASE_SSL").unwrap_or(false),
        )? {
            Store::Pool(pool) => {
                let p = p.with_journal(Box::new(Postgres(pool)));
                Some(match env.str("BANK_MONEY_URL") {
                    Some(url) => {
                        let signer = money_signer(env, "svc-money")?;
                        p.asking(MoneyHttp::new(url, signer, Box::new(UreqFetch::new())))
                    }
                    None => p,
                })
            }
            Store::Down(why) => return Err(why),
        },
        None => None,
    };
    let pay_in = match pay_in::for_stack(
        partner.is_some(),
        env.str("BANK_TEST_PAY_IN_RPC_URL"),
        env.str("BANK_TEST_PAY_IN_CHAIN_ID"),
        env.str("BANK_TEST_PAY_IN_TOKEN"),
        Box::new(UreqFetch::new()),
    )? {
        // Asked once at a start, so it takes no connection from anybody.
        Some(rail) => match db::open(
            env.str("DATABASE_URL").unwrap_or_default(),
            env.str("SERVICE_NAME").unwrap_or_default(),
            1,
            env.flag("DATABASE_SSL").unwrap_or(false),
        )? {
            Store::Pool(pool) => Some(rail.keeping(Box::new(SinceBlock(pool)))),
            Store::Down(why) => return Err(why),
        },
        None => None,
    };
    let cash_legs = cash_leg::for_stack(
        env.str("BANK_TEST_CASH_LEG_RATES"),
        env.str("BANK_TEST_CASH_LEG_VENUE_URL"),
        partner.is_some(),
        raw("APP_ENV"),
        raw("NODE_ENV"),
        Box::new(UreqFetch::new()),
    )?;
    Ok(Wiring {
        partner,
        freeze: Box::new(LedgerFreeze {
            url: env.str("LEDGER_URL").unwrap_or_default().to_owned(),
            fetch: Box::new(UreqFetch::new()),
        }),
        cash_legs,
        pay_in,
    })
}

fn spaces_wiring(env: &BankEnv) -> Result<spaces::Wiring, String> {
    let s2s = s2s_from_env(
        env.str("S2S_AUTH_MODE").unwrap_or("off"),
        env.str("S2S_KEYRING"),
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keyed = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    let secret = env
        .str("INTERNAL_SERVICE_SECRET")
        .unwrap_or_default()
        .to_owned();
    let signer = |audience: &str| CallSigner::new("svc-bank", audience, &secret, keyed.clone());
    let owned = |k: &str| env.raw.get(k).cloned();
    let card = ready::card_programme(env.str("BANK_CARD_ISSUER").unwrap_or("none"));
    Ok(spaces::Wiring {
        ledger: Box::new(LedgerHttp::new(
            env.str("LEDGER_URL").unwrap_or_default(),
            signer("svc-ledger"),
            Box::new(UreqFetch::new()),
        )),
        directory: match env.str("IDENTITY_URL") {
            Some(url) => Box::new(DirectoryHttp::new(
                url,
                signer("svc-identity"),
                Box::new(UreqFetch::new()),
            )),
            None => Box::new(NoDirectory),
        },
        lookups: Lookups::default(),
        rules: spaces::space::Rules {
            space_limit: owned("BANK_SPACE_LIMIT"),
            unlock_wait_hours: owned("BANK_SPACE_UNLOCK_WAIT_HOURS"),
        },
        terms: spaces::shared::Terms {
            invite_minutes: owned("BANK_SHARED_POT_INVITE_MINUTES"),
            people_cap: owned("BANK_SHARED_POT_PEOPLE_CAP"),
            card_programme: (
                match card.get("id") {
                    Some(Json::String(id)) => id.clone(),
                    _ => "none".to_owned(),
                },
                card.get("simulated") == Some(&Json::Bool(true)),
            ),
        },
        tables: spaces::Tables {
            currencies: owned("BANK_ACCOUNT_CURRENCIES"),
        },
    })
}

fn transfers_wiring(env: &BankEnv, bus: &Arc<JetStream>) -> Result<transfers::Wiring, String> {
    let s2s = s2s_from_env(
        env.str("S2S_AUTH_MODE").unwrap_or("off"),
        env.str("S2S_KEYRING"),
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keyed = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    let secret = env
        .str("INTERNAL_SERVICE_SECRET")
        .unwrap_or_default()
        .to_owned();
    let identity = |url: &str| {
        IdentityHttp::new(
            url,
            CallSigner::new("svc-bank", "svc-identity", &secret, keyed.clone()),
            Box::new(UreqFetch::new()),
        )
    };
    let owned = |k: &str| env.raw.get(k).cloned().filter(|v| !v.trim().is_empty());
    let settings = transfers::Settings {
        send_review: owned("BANK_PERSONAL_SEND_REVIEW_JSON"),
        step_up_required: env.str("BANK_STEP_UP_MONEY_OUT") == Some("required"),
        skip_confirmation: env.str("INTAFACED_BETA_SHORTCUT_CONFIRM") == Some("skip"),
        scheduled_transfers: env.flag("SCHEDULED_TRANSFERS_ENABLED").unwrap_or(false),
        batch_size: env.int("TRANSFER_BATCH_SIZE"),
        producer: env.str("SERVICE_NAME").unwrap_or("svc-bank").to_owned(),
    };
    let bus: Box<dyn transfers::ports::Bus> = Box::new(JetStreamBus(bus.clone()));
    Ok(match env.str("IDENTITY_URL") {
        Some(url) => transfers::Wiring {
            recipients: Box::new(identity(url)),
            lock: Box::new(identity(url)),
            kyc_gates: Some(Box::new(kyc_gates::IdentityKycGates::new(
                url,
                CallSigner::new("svc-bank", "svc-identity", &secret, keyed.clone()),
                Box::new(UreqFetch::new()),
            ))),
            handles: Some(Box::new(identity(url))),
            extras: Box::new(identity(url)),
            approvals: Box::new(service_kit::approvals::IdentityClient::new(
                "svc-bank",
                url,
                &secret,
                keyed.clone(),
                Arc::new(UreqFetch::new()),
                system_seconds,
            )),
            bus,
            settings,
        },
        None => transfers::Wiring {
            recipients: Box::new(NoIdentity),
            lock: Box::new(NoIdentity),
            kyc_gates: Some(Box::new(kyc_gates::UnconfiguredKycGates)),
            handles: None,
            extras: Box::new(NoIdentity),
            approvals: Box::new(transfers::NoApprovals),
            bus,
            settings,
        },
    })
}

fn outcomes(rows: Vec<Result<(), String>>) -> Vec<String> {
    rows.into_iter()
        .map(|r| if r.is_ok() { "completed" } else { "failed" }.to_owned())
        .collect()
}

fn recovery_jobs<'a>(
    door: &'a BankDoor,
    _env: &'a BankEnv,
) -> Vec<(&'static str, recovery::Job<'a>)> {
    vec![(
        "bank.recovery.announce_posted_transfers",
        Box::new(move |batch| {
            door.transfers_deps(|d| {
                transfers::personal::announce_unannounced(d, i64::from(batch))
                    .map(outcomes)
                    .map_err(|e| format!("{e:?}"))
            })
        }),
    )]
}

struct RecoveryLog<'a>(&'a Logger);

impl recovery::Hooks for RecoveryLog<'_> {
    fn result(&self, job: &str, c: RecoveryCounts) {
        let n = |v: usize| Json::int(i64::try_from(v).unwrap_or(i64::MAX));
        self.0.info(
            vec![
                ("job", Json::str(job)),
                ("scanned", n(c.scanned)),
                ("resolved", n(c.resolved)),
                ("stillUnknown", n(c.still_unknown)),
            ],
            "bank recovery job",
        );
    }

    fn error(&self, job: &str, err: &str) {
        self.0.error(
            vec![("err", Json::str(err)), ("job", Json::str(job))],
            "bank recovery job tick failed",
        );
    }

    fn skip(&self, message: &str) {
        self.0.info(Vec::new(), message);
    }
}

fn service_auth(env: &BankEnv) -> Result<ServiceAuth, String> {
    let str_of = |k: &str| env.str(k).unwrap_or_default().to_owned();
    let keyring = env.str("S2S_KEYRING");
    let s2s = s2s_from_env(
        &str_of("S2S_AUTH_MODE"),
        keyring,
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keys = match (s2s.mode, keyring) {
        (Some(mode), Some(ring)) => Some((
            ServiceVerifier::new("svc-bank", &parse_keyring(ring)?, system_seconds)?,
            mode,
        )),
        _ => None,
    };
    let secret = str_of("INTERNAL_SERVICE_SECRET");
    Ok(ServiceAuth {
        secret: (secret.chars().count() >= MIN_SECRET_LENGTH).then_some(secret),
        keys,
        trpc_bind: if str_of("INTERNAL_SERVICE_BODY_BIND") == "accept-both" {
            BodyBind::AcceptBoth
        } else {
            BodyBind::Require
        },
    })
}

fn earn_settings(env: &BankEnv) -> earn::Settings {
    earn::Settings {
        native_asset_id: env.str("TOKEN_ASSET_ID").unwrap_or("IFC").to_owned(),
    }
}

/// For the rooms of people's wallets: by the word the bank shares with them alone, where there is one.
fn money_signer(env: &BankEnv, audience: &str) -> Result<CallSigner, String> {
    match env.str("BANK_MONEY_SIGNING") {
        // Too short a word would be refused at every payment, so the bank says it at its start.
        Some(word) if word.len() < 32 => {
            Err("BANK_MONEY_SIGNING needs 32 characters or more".into())
        }
        Some(word) => Ok(CallSigner::new("svc-bank", audience, word, None)),
        None => signs_for(env, audience),
    }
}

fn call_signer(env: &BankEnv, audience: &str) -> Result<CallSigner, String> {
    let s2s = s2s_from_env(
        env.str("S2S_AUTH_MODE").unwrap_or("off"),
        env.str("S2S_KEYRING"),
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keyed = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    let secret = env.str("INTERNAL_SERVICE_SECRET").unwrap_or_default();
    Ok(CallSigner::new("svc-bank", audience, secret, keyed))
}

fn cards_wiring(env: &BankEnv) -> Result<cards::Wiring, String> {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    let node_env = raw("NODE_ENV");
    let partner =
        cards::terms::sim_partner_for(raw("BANK_CARD_SIM_PARTNER_JSON"), raw("APP_ENV"), node_env)?;
    let live =
        node_env == Some("production") || matches!(env.str("APP_ENV"), Some("staging" | "prod"));
    Ok(cards::Wiring {
        issuer: cards::issuer::Issuer::for_setting(
            env.str("BANK_CARD_ISSUER").unwrap_or("none"),
            live,
            partner,
        ),
        rank: match env.str("IDENTITY_URL") {
            Some(url) => Box::new(cards::reads::IdentityRankTier::new(
                url,
                call_signer(env, "svc-identity")?,
                Box::new(UreqFetch::new()),
            )),
            None => Box::new(cards::NoRankTier),
        },
        holds: Default::default(),
        settings: cards::Settings {
            module_enabled: env.flag("BANK_CARDS_ENABLED").unwrap_or(true),
            virtual_card_limit: cards::terms::parse_virtual_card_limit(raw(
                "BANK_CARD_PROGRAMME_JSON",
            )),
            cashback_rates: cards::terms::parse_cashback_rates(raw(
                "BANK_CARD_CASHBACK_RATES_JSON",
            )),
            spend_assets: cards::terms::parse_spend_assets(raw("BANK_CARD_SPEND_ASSETS")),
        },
    })
}

fn ramps_book_wiring(env: &BankEnv) -> Result<ramps::book::Wiring, String> {
    let Some(url) = env.str("IDENTITY_URL") else {
        return Ok(ramps::book::Wiring::none());
    };
    let s2s = s2s_from_env(
        env.str("S2S_AUTH_MODE").unwrap_or("off"),
        env.str("S2S_KEYRING"),
        env.str("S2S_SIGNING_KID"),
        env.str("S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keyed = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    let secret = env.str("INTERNAL_SERVICE_SECRET").unwrap_or_default();
    let identity = || {
        ramps::book::ports::IdentityHttp::new(
            url,
            CallSigner::new("svc-bank", "svc-identity", secret, keyed.clone()),
            Box::new(UreqFetch::new()),
        )
    };
    Ok(ramps::book::Wiring {
        mail: Box::new(identity()),
        devices: Box::new(identity()),
    })
}

fn ramps_onramp_wiring(env: &BankEnv) -> Result<ramps::onramp::Wiring, String> {
    use ramps::onramp::{payin, sim};
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    let refused = |(code, words): (&str, &str)| format!("{words} ({code})");
    let stand_in = sim::stand_in_for(
        raw("BANK_ONRAMP_RATES"),
        raw("BANK_ONRAMP_SIM_JSON"),
        raw("APP_ENV"),
        raw("NODE_ENV"),
    )
    .map_err(refused)?;
    let partner = payin::partner_for(
        raw("BANK_ONRAMP_PARTNER"),
        &payin::Config {
            catalogue: raw("BANK_PAYIN_SIM_JSON"),
            page_url: raw("BANK_PAYIN_SIM_PAGE_URL"),
            return_url: raw("BANK_PAYIN_SIM_RETURN_URL"),
            deliver_url: raw("BANK_PAYIN_SIM_DELIVER_URL"),
        },
        raw("APP_ENV"),
        raw("NODE_ENV"),
        || Box::new(UreqFetch::new()) as Box<dyn Fetch>,
    )
    .map_err(refused)?;
    Ok(ramps::onramp::Wiring {
        stand_in,
        partner,
        ..ramps::onramp::Wiring::none()
    })
}

fn ramps_wiring(env: &BankEnv) -> Result<ramps::Wiring, String> {
    let owned = |k: &str| env.raw.get(k).cloned().filter(|v| !v.trim().is_empty());
    Ok(ramps::Wiring {
        settings: ramps::Settings {
            offramp_cooling_hours: owned("BANK_OFFRAMP_COOLING_HOURS"),
            address_book_cap: owned("BANK_ADDRESS_BOOK_CAP"),
            destination_sanctions: owned("BANK_DESTINATION_SANCTIONS"),
            wallet_proof_window_minutes: owned("BANK_WALLET_PROOF_WINDOW_MINUTES"),
            wallet_proof_valid_days: owned("BANK_WALLET_PROOF_VALID_DAYS"),
            address_approval_link_minutes: owned("BANK_ADDRESS_APPROVAL_LINK_MINUTES"),
            app_env: owned("APP_ENV"),
            node_env: owned("NODE_ENV"),
        },
        book: ramps_book_wiring(env)?,
        onramp: ramps_onramp_wiring(env)?,
    })
}

fn automations_wiring(env: &BankEnv) -> Result<automations::Wiring, String> {
    let mut w = automations::Wiring::none();
    w.auto_invest = automations::auto_invest::Wiring {
        enabled: env.flag("AUTO_INVEST_ENABLED").unwrap_or(true),
    };
    pay_and_own_moves_wiring(env, w)
}

fn pay_and_own_moves_wiring(
    env: &BankEnv,
    mut wiring: automations::Wiring,
) -> Result<automations::Wiring, String> {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    let deliver = automations::own_moves::delivery::for_stack(
        env.str("BANK_ONRAMP_PARTNER"),
        env.str("BANK_PAYIN_SIM_DELIVER_URL"),
        raw("APP_ENV"),
        raw("NODE_ENV"),
        Box::new(UreqFetch::new()),
    )?;
    wiring.pay_yourself = automations::pay_yourself::Wiring {
        realised: Some(Box::new(
            automations::pay_yourself::realised::TradeRealised::new(
                env.str("TRADE_URL").unwrap_or_default(),
                call_signer(env, "svc-trade")?,
                Box::new(UreqFetch::new()),
            )
            .with_weekly(timers::weekly_enabled(env)),
        )),
        to_wallet: timers::payday_to_wallet(env),
    };
    wiring.own_moves = automations::own_moves::Wiring {
        deliver: deliver
            .map(|d| Box::new(d) as Box<dyn automations::own_moves::delivery::Delivery>),
        sanctions: env.str("BANK_DESTINATION_SANCTIONS").map(str::to_owned),
        deposits: None,
        at_home: timers::dollars_at_home(env),
    };
    if let Some(url) = env.str("BANK_WALLET_URL").filter(|url| !url.is_empty()) {
        let signer = money_signer(env, "svc-personal-pay")?;
        let fetch = Box::new(UreqFetch::new());
        wiring.spends = Some(automations::bank::Spends::new(url, signer, fetch));
    }
    Ok(wiring)
}

fn door(env: &BankEnv, store: Store, bus: &Arc<JetStream>) -> Result<BankDoor, String> {
    let str_of = |k: &str| env.str(k).unwrap_or_default().to_owned();
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    let test_age = test_age::open(raw(test_age::ENV), raw("APP_ENV"), raw("NODE_ENV"))?;
    let partner = partner_wiring(env)?;
    let spaces = spaces_wiring(env)?;
    let transfers = transfers_wiring(env, bus)?;
    let cards = cards_wiring(env)?;
    let edge_key = match env.str("EDGE_PRINCIPAL_PUBLIC_KEY") {
        None => None,
        Some(key) => Some(EdgeKey::from_env(
            &str_of("SERVICE_NAME"),
            key,
            env.int("EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS"),
            env.int("EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS"),
        )?),
    };
    let door = BankDoor::new_with_edge_key(
        DoorConfig {
            edge_secret: str_of("EDGE_PRINCIPAL_SECRET"),
            services: service_auth(env)?,
            env: env.raw.clone(),
            now: system_now,
            store,
        },
        edge_key,
    )?
    .with_test_age(test_age)
    .with_partner(partner)
    .with_spaces(spaces)
    .with_transfers(transfers)
    .with_earn(earn_settings(env))
    .with_cards(cards)
    .with_ramps(ramps_wiring(env)?)
    .with_automations(automations_wiring(env)?);
    Ok(door)
}

fn run() -> Result<(), String> {
    let env = env::load(&process_env()).map_err(|e| e.message)?;
    let str_of = |k: &str| env.str(k).unwrap_or_default().to_owned();
    let log = Logger::stdout(&str_of("LOG_LEVEL"));
    let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
    let telemetry = Telemetry::start(
        env.flag("OTEL_ENABLED").unwrap_or(false),
        &str_of("SERVICE_NAME"),
        &str_of("OTEL_EXPORTER_OTLP_ENDPOINT"),
        &str_of("APP_ENV"),
        fetch,
        log.clone(),
    );
    let out = serve(&env, &log, &telemetry);
    telemetry.shutdown();
    out
}

#[expect(
    clippy::too_many_lines,
    reason = "the boot, in index.ts's order, reads best as one sequence"
)]
fn serve(env: &BankEnv, log: &Logger, telemetry: &Telemetry) -> Result<(), String> {
    let str_of = |k: &str| env.str(k).unwrap_or_default().to_owned();
    let ssl = env.flag("DATABASE_SSL").unwrap_or(false);
    let pool_max = usize::try_from(env.int("DATABASE_POOL_MAX").unwrap_or(1)).unwrap_or(1);
    let store = db::open(
        &str_of("DATABASE_URL"),
        &str_of("SERVICE_NAME"),
        pool_max,
        ssl,
    )?;
    db::check_schema(&store)?;
    let bus = JetStream::connect(
        &str_of("NATS_URL"),
        &str_of("SERVICE_NAME"),
        Duration::from_secs(5),
    )
    .and_then(|js| {
        js.ensure_stream(&stream_config("bank", &str_of("NATS_STREAM_PREFIX")))
            .map(|()| js)
    })
    .map_err(|e| e.0)?;
    let ready_body = ready::body(env);
    let bus = Arc::new(bus);
    let door = door(env, store, &bus)?;

    let app = App {
        wire: door,
        service_name: str_of("SERVICE_NAME"),
        ready_body: ready_body.compact(),
    };
    let port_number = env.int("HTTP_PORT").unwrap_or(DEFAULT_PORT);
    let port = u16::try_from(port_number)
        .map_err(|_| format!("options.port should be >= 0 and < 65536. Received {port_number}."))?;
    let server =
        tiny_http::Server::http((str_of("HTTP_HOST").as_str(), port)).map_err(|e| e.to_string())?;

    let recovery_config = recovery::config(env);
    if let Err(warning) = recovery_config {
        log.warn(Vec::new(), warning);
    }
    let recovery = recovery_jobs(&app.wire, env);
    for (name, slice) in recovery::JOBS {
        if recovery_config.is_ok() && !recovery.iter().any(|(n, _)| *n == name) {
            log.warn(
                vec![("job", Json::str(name)), ("slice", Json::str(slice.name()))],
                "svc-bank recovery job not started: its slice is not ported",
            );
        }
    }
    let recovery_lock = match recovery_config {
        Ok(_) if !recovery.is_empty() => Some(AdvisoryLock(db::open_lock(
            &str_of("DATABASE_URL"),
            &str_of("SERVICE_NAME"),
            ssl,
        )?)),
        _ => None,
    };

    let table = timers::timers(env);
    let jobs = jobs(&app.wire, env);
    for t in table.iter().filter(|t| t.every.is_some()) {
        if !jobs.iter().any(|(name, _)| *name == t.name) {
            log.warn(
                vec![
                    ("timer", Json::str(t.name)),
                    ("slice", Json::str(t.slice.name())),
                ],
                "svc-bank timer not started: its slice is not ported",
            );
        }
    }

    if env.str("IDENTITY_URL").is_none() {
        log.warn(
            Vec::new(),
            "IDENTITY_URL is unset: svc-bank cannot check whether a recipient is frozen or closed, so every payment to ANOTHER user refuses (bank.recipient_check_unset). Moves between your own spaces still work.",
        );
    }
    if str_of("BANK_STEP_UP_MONEY_OUT") == "required" && env.str("IDENTITY_URL").is_none() {
        log.warn(
            Vec::new(),
            "BANK_STEP_UP_MONEY_OUT=required but IDENTITY_URL is unset: svc-bank cannot confirm step-up approvals, so every send to another person, business payment and card unfreeze/issue refuses (bank.step_up_unavailable).",
        );
    }
    let card = ready_body
        .get("cardProgramme")
        .cloned()
        .unwrap_or(Json::Null);
    let field = |j: &Json, k: &str| j.get(k).cloned().unwrap_or(Json::Null);
    log.info(
        vec![
            ("port", Json::int(i64::from(port))),
            (
                "scheduledTransfers",
                field(&ready_body, "scheduledTransfers"),
            ),
            ("autoInvest", field(&ready_body, "autoInvest")),
            (
                "stepUpMoneyOut",
                Json::str(str_of("BANK_STEP_UP_MONEY_OUT")),
            ),
            ("cardProgramme", field(&card, "id")),
            ("cardProgrammeSimulated", field(&card, "simulated")),
            ("recoveryJobs", Json::Bool(recovery_lock.is_some())),
        ],
        "svc-bank ready",
    );

    let stop = Arc::new(AtomicBool::new(false));
    for signal in [signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT] {
        signal_hook::flag::register(signal, stop.clone()).map_err(|e| e.to_string())?;
    }
    std::thread::scope(|scope| {
        if let (Ok(config), Some(lock)) = (recovery_config, &recovery_lock) {
            let stop = &stop;
            let recovery = &recovery;
            scope.spawn(move || {
                recovery::run(config, stop, lock, recovery, &RecoveryLog(log));
            });
        }
        for (name, job) in &jobs {
            let Some(Timer {
                every: Some(period),
                ..
            }) = table.iter().find(|t| t.name == *name).cloned()
            else {
                continue;
            };
            let stop = &stop;
            scope.spawn(move || {
                timers::every(period, stop, job.as_ref(), &|e| {
                    log.warn(
                        vec![("timer", Json::str(*name)), ("err", Json::str(e))],
                        "svc-bank timer run failed; the next tick retries",
                    );
                });
            });
        }
        server::serve(&server, &app, log, telemetry, &stop);
    });
    drop(server);
    bus.close();
    if let Some(AdvisoryLock(pool)) = &recovery_lock {
        pool.end();
    }
    app.wire.end();
    log.info(Vec::new(), "svc-bank stopped");
    Ok(())
}
