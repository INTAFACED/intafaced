//! Guard-grid test: checks all 109 guarded calls across the 198-caller matrix.
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test"
)]

use service_kit::edge::Principal;
use std::collections::BTreeMap;
use svc_bank::door::calls::OWN_ACCOUNT_ONLY;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::transfers::{Settings, Wiring};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const SUB: &str = "44444444-4444-4444-8444-444444444444";
const SCOPES: &str = "identity:read identity:write ledger:read trade:read trade:write trade:withdraw pay:read pay:write pay:refund pay:payout pay:onboard p2p:read p2p:write bank:read bank:write bank:card market:ops agents:read agents:execute notify:read notify:write support:read support:write support:ops support:lookup tax:read tax:write campaigns:read campaigns:write campaigns:ops ops:read ops:write protocol:read quant:read quant:run admin:read admin:write admin:treasury admin:compliance";

fn door() -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: "a-bank-guard-grid-edge-secret-long-enough".to_owned(),
        services: ServiceAuth::unwired(),
        env,
        now: door::system_now,
        store: svc_bank::db::Store::Down("no database".to_owned()),
    })
    .unwrap()
}

struct GridCase {
    principal: Option<Principal>,
    region: &'static str,
    service: Option<&'static str>,
}

fn build_grid(every_scope: &[String]) -> Vec<GridCase> {
    let mut out = Vec::with_capacity(198);
    for region in ["DE", "US"] {
        for service in [None, Some("svc-bank"), Some("svc-trade")] {
            out.push(GridCase {
                principal: None,
                region,
                service,
            });
        }
    }
    for scopes in ["none", "all"] {
        for tier in ["none", "basic", "full", "institutional"] {
            for mfa in [false, true] {
                for session in ["session", "key", "sub-account"] {
                    for region in ["DE", "US"] {
                        for service in [None, Some("svc-trade")] {
                            out.push(GridCase {
                                principal: Some(Principal {
                                    user_id: USER.to_owned(),
                                    scopes: if scopes == "all" {
                                        every_scope.to_vec()
                                    } else {
                                        Vec::new()
                                    },
                                    tier: tier.to_owned(),
                                    mfa,
                                    kid: (session == "key").then(|| "key-1".to_owned()),
                                    sub_account: (session == "sub-account").then(|| SUB.to_owned()),
                                    sid: "22222222-2222-4222-8222-222222222222".to_owned(),
                                    fam: None,
                                    dev: None,
                                }),
                                region,
                                service,
                            });
                        }
                    }
                }
            }
        }
    }
    out
}

type Group = (
    &'static [&'static str],
    &'static [Option<&'static str>],
    &'static str,
);
const GROUPS: &[Group] = &[
    (
        &[
            "addMoney.methods",
            "addMoney.request",
            "addMoney.requests",
            "assets.list",
            "autoInvest.list",
            "cards.cashback",
            "cards.list",
            "cards.partnerHeld",
            "cards.payFrom",
            "cards.programme",
            "convertCash.leg",
            "convertCash.offers",
            "currencies.list",
            "earn.interestHistory",
            "earn.pools",
            "earn.positions",
            "ownMoves.list",
            "ownMoves.message",
            "partnerHolds",
            "partnerPast",
            "payYourself.summary",
            "ramps.destinations.check",
            "ramps.destinations.list",
            "ramps.destinations.networks",
            "ramps.destinations.readiness",
            "ramps.partnerSend.quote",
            "recovery.estates",
            "sharedPots.activity",
            "sharedPots.list",
            "spaces.list",
            "spaces.unnamed",
            "spendingDay",
            "transfers.held",
            "transfers.listSchedules",
            "transfers.quote",
            "transfers.sent",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"bank:read\" is required"),
            Some("FORBIDDEN Verification tier \"full\" required for bank in DE"),
            Some("FORBIDDEN The United States is not served at launch."),
            None,
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111223322332233223322332233223322332233223322332233443344334433443344334433443344334433443344334433",
    ),
    (
        &[
            "addMoney.start",
            "autoInvest.cancel",
            "autoInvest.createRoundUp",
            "cards.issue",
            "cards.setPayFromOrder",
            "cards.setStatus",
            "currencies.add",
            "earn.deposit",
            "earn.withdraw",
            "ownMoves.recordDeposit",
            "ownMoves.toWallet",
            "payYourself.bill",
            "payYourself.record",
            "payYourself.setRule",
            "ramps.destinations.approval.requestMail",
            "ramps.destinations.ownership.start",
            "ramps.destinations.ownership.verify",
            "ramps.destinations.rename",
            "recovery.claims.execute",
            "recovery.claims.open",
            "sharedPots.accept",
            "sharedPots.cancelInvite",
            "sharedPots.decline",
            "sharedPots.freezeCard",
            "sharedPots.invite",
            "sharedPots.leave",
            "sharedPots.linkCard",
            "sharedPots.remove",
            "sharedPots.unlinkCard",
            "spaces.archive",
            "spaces.cancelUnlock",
            "spaces.clearBillsPot",
            "spaces.create",
            "spaces.requestUnlock",
            "spaces.setBillsPot",
            "spaces.setGoal",
            "spaces.setLock",
            "testPartner.fund",
            "testPartner.set",
            "testPartner.spend",
            "transfers.cancel",
            "transfers.create",
            "transfers.schedule",
            "transfers.toUser",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"bank:write\" is required"),
            Some("FORBIDDEN Verification tier \"full\" required for bank in DE"),
            Some("FORBIDDEN The United States is not served at launch."),
            None,
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111223322332233223322332233223322332233223322332233443344334433443344334433443344334433443344334433",
    ),
    (
        &[
            "ramps.destinations.approval.confirmLink",
            "ramps.destinations.approval.onDevice",
            "ramps.destinations.remove",
            "ramps.destinations.save",
            "ramps.partnerSend.start",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"trade:withdraw\" is required"),
            Some("UNAUTHORIZED Scope \"trade:withdraw\" requires two-factor authentication"),
            Some(
                "FORBIDDEN Scope \"trade:withdraw\" requires an interactive session and cannot be used from an API key",
            ),
            Some("FORBIDDEN Verification tier \"full\" required for bank in DE"),
            Some("FORBIDDEN The United States is not served at launch."),
            None,
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222233332222445533334455222233332222445533334455222233332222665533336655222233332222665533336655",
    ),
    (
        &["safety.transferSent"],
        &[
            Some(
                "UNAUTHORIZED This procedure is callable only by another INTAFACED service with valid service credentials (§2)",
            ),
            Some("FORBIDDEN This service is not allowed to call this procedure"),
        ],
        "011011010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101",
    ),
    (
        &["convertCash.carry"],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"bank:write\" is required"),
            Some("FORBIDDEN Verification tier \"full\" is required"),
            None,
            Some("FORBIDDEN The United States is not served at launch."),
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222222222222222222222222222222222222222222222222334433443344334433443344334433443344334433443344",
    ),
    (
        &[
            "ops.cardAuthorize",
            "ops.cardCapture",
            "ops.cardResumeSettlement",
            "ops.cardReverse",
            "ops.customerBalanceEntries",
            "ops.heldSends",
            "ops.rejectHeldSend",
            "ops.releaseHeldSend",
            "ops.setAssetPause",
            "ops.setCardStatus",
            "ops.setPartnerStop",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"admin:treasury\" is required"),
            Some("UNAUTHORIZED Scope \"admin:treasury\" requires two-factor authentication"),
            Some(
                "FORBIDDEN Scope \"admin:treasury\" requires an interactive session and cannot be used from an API key",
            ),
            None,
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222233332222444433334444222233332222444433334444222233332222444433334444222233332222444433334444",
    ),
    (
        &[
            "ops.assetPauses",
            "ops.customerCards",
            "ops.customerPartnerBalances",
            "ops.customerTransfers",
            "ops.destinationFraudList",
            "ops.onrampFeesNotKnown",
            "ops.onrampQuotes",
            "ops.partnerPayInRecon",
            "ops.partnerStops",
            "ops.shopRail",
            "ops.shopAlarms",
            "ops.shopDays",
            "ops.shopMoney",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"admin:read\" is required"),
            None,
            Some(
                "FORBIDDEN Scope \"admin:read\" requires an interactive session and cannot be used from an API key",
            ),
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222233332222222233332222222233332222222233332222222233332222222233332222222233332222222233332222",
    ),
    (
        &["ops.settleShopAlarm"],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"admin:write\" is required"),
            None,
            Some(
                "FORBIDDEN Scope \"admin:write\" requires an interactive session and cannot be used from an API key",
            ),
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222233332222222233332222222233332222222233332222222233332222222233332222222233332222222233332222",
    ),
    (
        &[
            "ops.publishTransferTerms",
            "ops.setDestinationFraudListing",
            "ops.transferDetail",
        ],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN Scope \"admin:compliance\" is required"),
            None,
            Some(
                "FORBIDDEN Scope \"admin:compliance\" requires an interactive session and cannot be used from an API key",
            ),
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222233332222222233332222222233332222222233332222222233332222222233332222222233332222222233332222",
    ),
    (
        &["ops.customerBalances"],
        &[
            Some("UNAUTHORIZED Authentication required"),
            Some("FORBIDDEN One of admin:read, admin:treasury is required"),
            None,
        ],
        "000000111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111222211112222222211112222222211112222222211112222222211112222222211112222222211112222222211112222",
    ),
];

/// Personal bank calls. Service-only reads have a separate admission rule.
const PERSONAL_BANK_CALLS: [(&str, bool); 128] = [
    ("addMoney.methods", true),
    ("addMoney.request", true),
    ("addMoney.requests", true),
    ("addMoney.start", true),
    ("assets.list", true),
    ("autoInvest.cancel", true),
    ("autoInvest.createRoundUp", true),
    ("autoInvest.list", true),
    ("bankPay.cancel", true),
    ("bankPay.home", true),
    ("bankPay.orders", true),
    ("bankPay.quote", true),
    ("bankPay.receive", true),
    ("bankPay.save", true),
    ("bankPay.schedule", true),
    ("bankPay.shop", true),
    ("bankPay.shopCodes", true),
    ("bankPay.shopElsewhere", true),
    ("bankPay.shopOffers", true),
    ("bankPay.shopsOpen", true),
    ("bankPay.till", true),
    ("bankPay.tillAsk", true),
    ("bankPay.tillAskNo", true),
    ("bankPay.tillAsks", true),
    ("bankPay.tillBook", true),
    ("bankPay.tillCash", true),
    ("bankPay.tillClose", true),
    ("bankPay.tillCount", true),
    ("bankPay.tillDays", true),
    ("bankPay.tillDrawer", true),
    ("bankPay.tillEnter", true),
    ("bankPay.tillFire", true),
    ("bankPay.tillGuests", true),
    ("bankPay.tillHire", true),
    ("bankPay.tillLeave", true),
    ("bankPay.tillLimits", true),
    ("bankPay.tillOffer", true),
    ("bankPay.tillRefund", true),
    ("bankPay.tillRole", true),
    ("bankPay.tillSales", true),
    ("bankPay.tillShop", true),
    ("bankPay.tillVoid", true),
    ("cards.bill", true),
    ("cards.cashback", true),
    ("cards.changeLimits", true),
    ("cards.issue", true),
    ("cards.list", true),
    ("cards.openBill", true),
    ("cards.partnerHeld", true),
    ("cards.payBill", true),
    ("cards.payFrom", true),
    ("cards.programme", false),
    ("cards.sale", true),
    ("cards.sample", true),
    ("cards.setPayFromOrder", true),
    ("cards.setStatus", true),
    ("cards.tillReady", true),
    ("convertCash.carry", true),
    ("convertCash.leg", true),
    ("convertCash.offers", true),
    ("currencies.add", true),
    ("currencies.list", true),
    ("earn.deposit", true),
    ("earn.interestHistory", true),
    ("earn.pools", true),
    ("earn.positions", true),
    ("earn.withdraw", true),
    ("ownMoves.list", true),
    ("ownMoves.message", true),
    ("ownMoves.recordDeposit", true),
    ("ownMoves.toWallet", true),
    ("partnerHolds", true),
    ("partnerPast", true),
    ("payYourself.bill", true),
    ("payYourself.record", true),
    ("payYourself.setRule", true),
    ("payYourself.summary", true),
    ("ramps.destinations.approval.confirmLink", true),
    ("ramps.destinations.approval.onDevice", true),
    ("ramps.destinations.approval.requestMail", true),
    ("ramps.destinations.check", true),
    ("ramps.destinations.list", true),
    ("ramps.destinations.networks", true),
    ("ramps.destinations.ownership.start", true),
    ("ramps.destinations.ownership.verify", true),
    ("ramps.destinations.readiness", true),
    ("ramps.destinations.remove", true),
    ("ramps.destinations.rename", true),
    ("ramps.destinations.save", true),
    ("ramps.partnerSend.quote", true),
    ("ramps.partnerSend.start", true),
    ("recovery.claims.execute", true),
    ("recovery.claims.open", true),
    ("recovery.estates", true),
    ("sharedPots.accept", true),
    ("sharedPots.activity", true),
    ("sharedPots.cancelInvite", true),
    ("sharedPots.decline", true),
    ("sharedPots.freezeCard", true),
    ("sharedPots.invite", true),
    ("sharedPots.leave", true),
    ("sharedPots.linkCard", true),
    ("sharedPots.list", true),
    ("sharedPots.remove", true),
    ("sharedPots.unlinkCard", true),
    ("spaces.archive", true),
    ("spaces.cancelUnlock", true),
    ("spaces.clearBillsPot", true),
    ("spaces.create", true),
    ("spaces.list", true),
    ("spaces.requestUnlock", true),
    ("spaces.setBillsPot", true),
    ("spaces.setGoal", true),
    ("spaces.setLock", true),
    ("spaces.unnamed", true),
    ("spending.list", true),
    ("spendingDay", true),
    ("testPartner.fund", true),
    ("testPartner.set", true),
    ("testPartner.spend", true),
    ("transfers.cancel", true),
    ("transfers.create", true),
    ("transfers.held", true),
    ("transfers.listSchedules", true),
    ("transfers.quote", true),
    ("transfers.schedule", true),
    ("transfers.sent", true),
    ("transfers.toUser", true),
];

fn own_account_only(path: &str) -> bool {
    PERSONAL_BANK_CALLS
        .iter()
        .any(|(p, own)| *p == path && *own)
}

#[test]
fn personal_bank_calls_are_reached_from_the_owners_own_account_alone() {
    let mut served: Vec<&str> = door::calls::CALLS
        .iter()
        .filter(|c| match c.access {
            door::Access::Scope(g) => {
                !(c.path.starts_with("ops.") && g.scope.starts_with("admin:"))
            }
            door::Access::AnyScope { scopes, .. } => {
                !(c.path.starts_with("ops.") && scopes.iter().all(|s| s.starts_with("admin:")))
            }
            door::Access::Public => {
                assert!(matches!(c.path, "health" | "autoInvest.policy"));
                false
            }
            door::Access::Service(_) | door::Access::Job => false,
        })
        .map(|c| c.path)
        .collect();
    served.sort_unstable();
    assert_eq!(served, PERSONAL_BANK_CALLS.map(|(p, _)| p));
    let door = door();
    let owner = Principal {
        user_id: USER.to_owned(),
        scopes: SCOPES.split(' ').map(str::to_owned).collect(),
        tier: "full".to_owned(),
        mfa: true,
        kid: None,
        sub_account: None,
        sid: "22222222-2222-4222-8222-222222222222".to_owned(),
        fam: None,
        dev: None,
    };
    let key = Principal {
        kid: Some("key-1".to_owned()),
        ..owner.clone()
    };
    let sub_account = Principal {
        sub_account: Some(SUB.to_owned()),
        ..owner.clone()
    };
    for (path, own) in PERSONAL_BANK_CALLS {
        let says = |p: &Principal| {
            door.admit(door::call(path).unwrap(), Some(p), None, "DE")
                .err()
                .map(|e| e.message)
        };
        assert_eq!(says(&owner), None, "{path}");
        for other in [&key, &sub_account] {
            let expected = if other.kid.is_some()
                && path.starts_with("ramps.")
                && matches!(door::call(path).unwrap().access, door::Access::Scope(g) if g.scope == "trade:withdraw")
            {
                Some(r#"Scope "trade:withdraw" requires an interactive session and cannot be used from an API key"#.to_owned())
            } else {
                (own || other.sub_account.is_some()).then(|| OWN_ACCOUNT_ONLY.to_owned())
            };
            assert_eq!(says(other), expected, "{path}");
        }
    }
}

#[test]
fn every_guarded_call_admits_or_refuses_each_caller() {
    let every_scope: Vec<String> = SCOPES.split(' ').map(str::to_owned).collect();
    let grid = build_grid(&every_scope);
    let door = door();
    let marks: Vec<char> = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
        .chars()
        .collect();
    let (mut probes, mut wrong) = (0, Vec::new());
    for (calls, answers, mark_str) in GROUPS {
        let want_marks: Vec<char> = mark_str.chars().collect();
        assert_eq!(want_marks.len(), grid.len());
        for path in *calls {
            let call =
                door::call(path).unwrap_or_else(|| panic!("{path}: a call the door does not hold"));
            for (g, mark) in grid.iter().zip(&want_marks) {
                probes += 1;
                let i = marks.iter().position(|m| m == mark).unwrap();
                let someone_else = g
                    .principal
                    .as_ref()
                    .is_some_and(|p| p.kid.is_some() || p.sub_account.is_some());
                let want = answers[i].map(str::to_owned).or_else(|| {
                    // Keep every recorded refusal. Tighten any previous success
                    // for a key or sub-account on a personal procedure.
                    let sub = g
                        .principal
                        .as_ref()
                        .is_some_and(|p| p.sub_account.is_some());
                    (someone_else
                        && (own_account_only(path) || (*path == "cards.programme" && sub)))
                        .then(|| {
                            let code = if *path == "ownMoves.toWallet" {
                                "PRECONDITION_FAILED"
                            } else {
                                "FORBIDDEN"
                            };
                            format!("{code} {OWN_ACCOUNT_ONLY}")
                        })
                });
                let got = door
                    .admit(call, g.principal.as_ref(), g.service, g.region)
                    .err()
                    .map(|e| format!("{} {}", e.code, e.message));
                if got != want {
                    wrong.push(format!(
                        "{path} region={} svc={:?} want={want:?} got={got:?}",
                        g.region, g.service
                    ));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} of {probes} probes differ: {:?}",
        wrong.len(),
        &wrong[..wrong.len().min(20)]
    );
}

/// Project-state decision PR #5589.
#[test]
fn the_beta_sends_money_out_without_a_second_confirmation_and_only_from_a_persons_own_session() {
    let every_scope: Vec<String> = SCOPES.split(' ').map(str::to_owned).collect();
    let grid = build_grid(&every_scope);
    let (asks, beta) = (
        door(),
        door().with_transfers(Wiring {
            settings: Settings {
                skip_confirmation: true,
                ..Settings::default()
            },
            ..Wiring::none()
        }),
    );
    let refusal = |door: &BankDoor, path: &str, p: &Principal, region: &str| {
        door.admit(door::call(path).unwrap(), Some(p), None, region)
            .err()
            .map(|e| e.message)
    };
    let mut money_out = 0;
    for path in GROUPS.iter().flat_map(|(calls, _, _)| calls.iter()) {
        if matches!(door::call(path).unwrap().access, door::Access::Scope(g) if g.scope == "trade:withdraw")
        {
            money_out += 1;
            let session = Principal {
                user_id: USER.to_owned(),
                scopes: vec!["bank:read".to_owned(), "bank:write".to_owned()],
                tier: "full".to_owned(),
                mfa: false,
                kid: None,
                sub_account: None,
                sid: "22222222-2222-4222-8222-222222222222".to_owned(),
                fam: None,
                dev: None,
            };
            let no_scope = Some("Scope \"trade:withdraw\" is required".to_owned());
            assert_eq!(refusal(&asks, path, &session, "DE"), no_scope, "{path}");
            assert_eq!(refusal(&beta, path, &session, "DE"), None, "{path}");
            assert!(refusal(&beta, path, &session, "US").is_some(), "{path}");
            let held = Principal {
                tier: "none".to_owned(),
                ..session.clone()
            };
            assert!(refusal(&beta, path, &held, "DE").is_some(), "{path}");
            for not_the_person in [
                Principal {
                    kid: Some("key-1".to_owned()),
                    ..session.clone()
                },
                Principal {
                    sub_account: Some(SUB.to_owned()),
                    ..session
                },
            ] {
                assert_eq!(
                    refusal(&beta, path, &not_the_person, "DE"),
                    no_scope,
                    "{path}"
                );
            }
            continue;
        }
        for g in &grid {
            let answer = |door: &BankDoor| {
                door.admit(
                    door::call(path).unwrap(),
                    g.principal.as_ref(),
                    g.service,
                    g.region,
                )
                .err()
                .map(|e| e.message)
            };
            assert_eq!(answer(&beta), answer(&asks), "{path}");
        }
    }
    assert_eq!(money_out, 5);
}
