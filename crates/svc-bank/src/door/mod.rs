pub mod calls;
mod card_moves;
pub mod inputs;
pub mod jobs;
pub mod rest;

use std::collections::BTreeMap;

use service_kit::access::{self, Jurisdiction};
use service_kit::edge::{self, EdgeKey, MIN_SECRET_LENGTH, Principal};
use service_kit::json::Json;
use service_kit::s2s::Mode;
use service_kit::s2s_verify::{self, BodyBind, Incoming, ServiceVerifier};
use service_kit::schema::Value;
use service_kit::server::{Door, Reply, Request, RequestIds, Response};
use service_kit::time::Instant;
use service_kit::trpc::{self, TrpcError};

use crate::db::Store;

pub use calls::Slice;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Query,
    Mutation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Kyc {
    pub module: &'static str,
    pub min_tier: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Region {
    pub kyc: Option<Kyc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scoped {
    pub scope: &'static str,
    pub tier: Option<&'static str>,
    pub person: bool,
    pub region: Option<Region>,
    pub own_session: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Public,
    Job,
    Service(&'static [&'static str]),
    Scope(Scoped),
    AnyScope {
        scopes: &'static [&'static str],
        person: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Call {
    pub path: &'static str,
    pub kind: Kind,
    pub access: Access,
    pub slice: Slice,
    pub has_input: bool,
}

pub fn call(path: &str) -> Option<&'static Call> {
    calls::CALLS.iter().find(|c| c.path == path)
}

pub fn callers() -> Vec<(&'static str, &'static str, &'static str)> {
    let mut out: Vec<_> = calls::CALLS
        .iter()
        .map(|c| {
            let kind = match c.kind {
                Kind::Query => "query",
                Kind::Mutation => "mutation",
            };
            let caller = match c.access {
                Access::Public | Access::Job => "public",
                Access::Service(_) => "service",
                Access::Scope(_) | Access::AnyScope { .. } => "scope",
            };
            (c.path, kind, caller)
        })
        .collect();
    out.sort_unstable();
    out
}

pub struct Ctx<'a> {
    pub call: &'static Call,
    pub input: Value,
    pub principal: Option<&'a Principal>,
    pub region: &'a str,
    pub jurisdiction: &'a Jurisdiction,
    pub now: Instant,
}

pub fn not_ported(slice: Slice) -> TrpcError {
    TrpcError::plain(
        "INTERNAL_SERVER_ERROR",
        format!("svc-bank in Rust: the {} slice is not ported", slice.name()),
    )
}

pub struct ServiceAuth {
    pub secret: Option<String>,
    pub keys: Option<(ServiceVerifier, Mode)>,
    pub trpc_bind: BodyBind,
}

impl ServiceAuth {
    pub fn unwired() -> ServiceAuth {
        ServiceAuth {
            secret: None,
            keys: None,
            trpc_bind: BodyBind::Require,
        }
    }

    pub fn service(&self, req: &Request<'_>, bind: BodyBind, now: i64) -> Option<String> {
        let incoming = Incoming {
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: Some(req.body.as_bytes()),
        };
        match &self.keys {
            Some((v, mode)) => {
                s2s_verify::verify_request(
                    &incoming,
                    Some(v),
                    self.secret.as_deref(),
                    *mode,
                    bind,
                    now,
                )
                .service
            }
            None => self
                .secret
                .as_deref()
                .filter(|s| !s.is_empty())
                .and_then(|s| s2s_verify::verify_legacy(&incoming, s, bind, now).ok()),
        }
    }
}

pub struct DoorConfig {
    pub edge_secret: String,
    pub services: ServiceAuth,
    pub env: BTreeMap<String, String>,
    pub now: fn() -> Instant,
    pub store: Store,
}

pub struct BankDoor {
    secret: Option<String>,
    services: ServiceAuth,
    jurisdiction: Jurisdiction,
    dev: bool,
    prod_posture: bool,
    now: fn() -> Instant,
    requests: RequestIds,
    edge_key: Option<EdgeKey>,
    store: Store,
    partner: crate::partner::router::Wiring,
    spaces: crate::spaces::Wiring,
    transfers: crate::transfers::Wiring,
    earn: crate::earn::Settings,
    cards: crate::cards::Wiring,
    loans: crate::loans::Wiring,
    ramps: crate::ramps::Wiring,
    pub(crate) automations: crate::automations::Wiring,
    pub(crate) bills: crate::bills::Wiring,
    activity: crate::activity::Wiring,
    global: crate::global::Wiring,
    card_programme: crate::card_programme::Wiring,
    bank_api: crate::bank_api::Wiring,
    test_age_open: bool,
    test_partner_tools_only: bool,
    partner_account: crate::partner_account::Wiring,
}

pub fn system_now() -> Instant {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    Instant(ms)
}

const SESSION_REQUIRED: &str = "A signed-in user session is required";

fn forbidden(message: &str) -> TrpcError {
    TrpcError::plain("FORBIDDEN", message)
}

fn unauthenticated_service() -> TrpcError {
    TrpcError::plain(
        "UNAUTHORIZED",
        "This procedure is callable only by another INTAFACED service with valid service credentials (§2)",
    )
}

fn test_partner_tools_only(env: &BTreeMap<String, String>) -> Result<bool, String> {
    match env.get("BANK_TEST_PARTNER_WRITES").map(|v| v.trim()) {
        None | Some("" | "people") => Ok(false),
        Some("tools") => Ok(true),
        Some(other) => Err(format!(
            "svc-bank: BANK_TEST_PARTNER_WRITES must be unset, people or tools (got {other:?})"
        )),
    }
}

impl BankDoor {
    pub fn new(config: DoorConfig) -> Result<BankDoor, String> {
        Self::new_with_edge_key(config, None)
    }

    /// Build the door with an optional Ed25519 public key so it can boot without `EDGE_PRINCIPAL_SECRET`.
    /// In production posture, once `edge_key` is set, any legacy HMAC secret is dropped.
    pub fn new_with_edge_key(
        config: DoorConfig,
        edge_key: Option<EdgeKey>,
    ) -> Result<BankDoor, String> {
        let has_secret = !config.edge_secret.is_empty();
        if (has_secret && config.edge_secret.chars().count() < MIN_SECRET_LENGTH)
            || (!has_secret && edge_key.is_none())
        {
            return Err(format!(
                "svc-bank: EDGE_PRINCIPAL_SECRET must be at least {MIN_SECRET_LENGTH} characters to mount /trpc. \
                 Without it the principal header is caller-controlled and every scope check is decorative (§9)."
            ));
        }
        let prod_posture = service_kit::posture::is_production_posture(&config.env);
        let secret = if has_secret && !(edge_key.is_some() && prod_posture) {
            Some(config.edge_secret)
        } else {
            None
        };
        Ok(BankDoor {
            secret,
            services: config.services,
            jurisdiction: Jurisdiction::from_env(&config.env)?,
            dev: config.env.get("NODE_ENV").map(String::as_str) != Some("production"),
            prod_posture,
            now: config.now,
            requests: RequestIds::new(),
            edge_key,
            store: config.store,
            partner: crate::partner::router::Wiring::none(),
            spaces: crate::spaces::Wiring::none(),
            transfers: crate::transfers::Wiring::none(),
            earn: crate::earn::Settings::default(),
            cards: crate::cards::Wiring::none(),
            loans: crate::loans::Wiring::none(),
            ramps: crate::ramps::Wiring::none(),
            automations: crate::automations::Wiring::none(),
            bills: crate::bills::Wiring::none(),
            activity: crate::activity::Wiring::none(),
            global: crate::global::Wiring::none(),
            card_programme: crate::card_programme::Wiring::none(),
            bank_api: crate::bank_api::Wiring::none(),
            test_age_open: false,
            test_partner_tools_only: test_partner_tools_only(&config.env)?,
            partner_account: crate::partner_account::Wiring::from_env(&config.env)?,
        })
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn end(&self) {
        self.store.end();
    }

    pub fn now(&self) -> Instant {
        (self.now)()
    }

    pub fn transfers_deps<T>(&self, f: impl FnOnce(&crate::transfers::Deps<'_>) -> T) -> T {
        let custody = self.partner.custody(&self.store);
        f(&crate::transfers::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody: &custody,
            partner: &self.partner,
            spaces: &self.spaces,
            w: &self.transfers,
            now: self.now(),
        })
    }

    pub fn earn_deps<T>(&self, now: Instant, f: impl FnOnce(&crate::earn::Deps<'_>) -> T) -> T {
        f(&crate::earn::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody_layer: &self.partner.custody_layer,
            recipients: self.transfers.recipients.as_ref(),
            approvals: self.transfers.approvals.as_ref(),
            settings: &self.earn,
            now,
        })
    }

    pub fn loans_deps<T>(
        &self,
        now: Instant,
        f: impl FnOnce(&crate::loans::ports::Deps<'_>) -> T,
    ) -> T {
        let bus_calls = crate::loans::ports::BusMarginCalls {
            bus: self.transfers.bus.as_ref(),
            producer: "svc-bank",
            now,
        };
        let record_only = crate::loans::ports::RecordOnly;
        f(&crate::loans::ports::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody_layer: &self.partner.custody_layer,
            approvals: self.transfers.approvals.as_ref(),
            prices: self.loans.prices.as_ref(),
            venue: self.loans.venue.as_ref(),
            margin_calls: if self.loans.publish_margin_calls {
                &bus_calls
            } else {
                &record_only
            },
            affiliates: self.loans.affiliates.as_ref(),
            settings: &self.loans.settings,
            now,
        })
    }

    pub fn with_loans(mut self, wiring: crate::loans::Wiring) -> BankDoor {
        self.loans = wiring;
        self
    }

    pub fn with_global(mut self, wiring: crate::global::Wiring) -> BankDoor {
        self.global = wiring;
        self
    }

    pub fn with_card_programme(mut self, wiring: crate::card_programme::Wiring) -> BankDoor {
        self.card_programme = wiring;
        self
    }

    pub fn with_bank_api(mut self, wiring: crate::bank_api::Wiring) -> BankDoor {
        self.bank_api = wiring;
        self
    }

    pub fn bank_api(&self) -> &crate::bank_api::Wiring {
        &self.bank_api
    }

    pub fn bank_api_deps<T>(
        &self,
        now: Instant,
        f: impl FnOnce(&crate::bank_api::Deps<'_>) -> T,
    ) -> T {
        let custody = self.partner.custody(&self.store);
        f(&crate::bank_api::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody: &custody,
            test_partner: self.partner.partner.as_ref(),
            w: &self.bank_api,
            now,
            clock: self.now,
        })
    }

    pub fn with_ramps(mut self, wiring: crate::ramps::Wiring) -> BankDoor {
        self.ramps = wiring;
        self
    }

    pub fn ramps(&self) -> &crate::ramps::Wiring {
        &self.ramps
    }

    pub fn ramps_deps<T>(&self, now: Instant, f: impl FnOnce(&crate::ramps::Deps<'_>) -> T) -> T {
        f(&crate::ramps::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            partner: &self.partner,
            transfers: &self.transfers,
            w: &self.ramps,
            now,
            clock: self.now,
        })
    }

    pub fn with_activity(mut self, wiring: crate::activity::Wiring) -> BankDoor {
        self.activity = wiring;
        self
    }

    pub fn activity_deps<T>(
        &self,
        now: Instant,
        f: impl FnOnce(&crate::activity::Deps<'_>) -> T,
    ) -> T {
        f(&crate::activity::Deps {
            door: self,
            w: &self.activity,
            now,
        })
    }

    pub fn spaces(&self) -> &crate::spaces::Wiring {
        &self.spaces
    }

    pub fn with_earn(mut self, settings: crate::earn::Settings) -> BankDoor {
        self.earn = settings;
        self
    }

    pub fn with_cards(mut self, wiring: crate::cards::Wiring) -> BankDoor {
        self.cards = wiring;
        self
    }

    pub fn cards(&self) -> &crate::cards::Wiring {
        &self.cards
    }

    pub fn cards_deps<T>(&self, now: Instant, f: impl FnOnce(&crate::cards::Deps<'_>) -> T) -> T {
        let custody = self.partner.custody(&self.store);
        let t = crate::transfers::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody: &custody,
            partner: &self.partner,
            spaces: &self.spaces,
            w: &self.transfers,
            now,
        };
        f(&crate::cards::Deps {
            t: &t,
            w: &self.cards,
            rates: self.loans.prices.as_ref(),
        })
    }

    pub fn with_automations(mut self, wiring: crate::automations::Wiring) -> BankDoor {
        self.automations = wiring;
        self
    }

    pub fn automations_deps<T>(
        &self,
        now: Instant,
        f: impl FnOnce(&crate::automations::Deps<'_>) -> T,
    ) -> T {
        let custody = self.partner.custody(&self.store);
        let t = crate::transfers::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody: &custody,
            partner: &self.partner,
            spaces: &self.spaces,
            w: &self.transfers,
            now,
        };
        f(&crate::automations::Deps {
            t: &t,
            w: &self.automations,
            earn: &self.earn,
        })
    }

    pub fn with_bills(mut self, wiring: crate::bills::Wiring) -> BankDoor {
        self.bills = wiring;
        self
    }

    pub fn bills_deps<T>(&self, now: Instant, f: impl FnOnce(&crate::bills::Deps<'_>) -> T) -> T {
        let custody = self.partner.custody(&self.store);
        let t = crate::transfers::Deps {
            store: &self.store,
            ledger: self.spaces.ledger.as_ref(),
            custody: &custody,
            partner: &self.partner,
            spaces: &self.spaces,
            w: &self.transfers,
            now,
        };
        f(&crate::bills::Deps {
            t: &t,
            w: &self.bills,
        })
    }

    pub fn with_partner(mut self, wiring: crate::partner::router::Wiring) -> BankDoor {
        self.partner = wiring;
        self
    }

    pub fn with_spaces(mut self, wiring: crate::spaces::Wiring) -> BankDoor {
        self.spaces = wiring;
        self
    }

    pub fn with_transfers(mut self, wiring: crate::transfers::Wiring) -> BankDoor {
        self.transfers = wiring;
        self
    }

    pub fn with_test_age(mut self, open: bool) -> BankDoor {
        self.test_age_open = open;
        self
    }

    pub fn with_partner_account(mut self, wiring: crate::partner_account::Wiring) -> BankDoor {
        self.partner_account = wiring;
        self
    }

    pub fn partner_account(&self) -> crate::partner_account::Deps<'_> {
        crate::partner_account::Deps {
            store: &self.store,
            partner: &self.partner,
            wiring: &self.partner_account,
            now: (self.now)(),
        }
    }

    pub fn partner(&self) -> &crate::partner::router::Wiring {
        &self.partner
    }

    pub fn with_edge_key(mut self, key: EdgeKey) -> BankDoor {
        if self.prod_posture {
            self.secret = None;
        }
        self.edge_key = Some(key);
        self
    }

    fn handle_call(&self, ctx: &Ctx<'_>) -> Result<Option<Json>, TrpcError> {
        match ctx.call.slice {
            Slice::Door => Ok(Some(Json::obj([
                ("ok", Json::Bool(true)),
                ("service", Json::str("svc-bank")),
            ]))),
            Slice::CreditPreviews => crate::credit_previews::answer(ctx)
                .unwrap_or_else(|| Err(not_ported(Slice::CreditPreviews))),
            Slice::Partner if ctx.call.path == "testPartner.settlePayment" => self
                .bank_api_deps(ctx.now, |d| crate::bank_api::router::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::Partner))),
            Slice::BankApi => self
                .bank_api_deps(ctx.now, |d| crate::bank_api::router::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::BankApi))),
            Slice::Partner
                if ctx.call.path == "testPartner.cardRefund" && self.partner.partner.is_some() =>
            {
                self.card_refund(ctx)
            }
            Slice::Partner => crate::partner::router::answer(&self.partner, &self.store, ctx)
                .unwrap_or_else(|| Err(not_ported(Slice::Partner))),
            Slice::PartnerAccount => crate::partner_account::answer(&self.partner_account(), ctx)
                .unwrap_or_else(|| Err(not_ported(Slice::PartnerAccount))),
            Slice::Spaces => {
                let freeze = |card_id: &str, user: &str| {
                    self.cards_deps(ctx.now, |d| {
                        crate::cards::core::freeze_for_holder(d, card_id, user)
                    })
                };
                let card_held = |user: &str, asset: &str| {
                    self.cards_deps(ctx.now, |d| {
                        crate::cards::reads::test_card_holds(d, &d.w.holds).map_or(Ok(None), |h| {
                            crate::cards::reads::HoldReads::figures(&h, user, asset).map(|f| f.held)
                        })
                    })
                };
                crate::spaces::router::answer(
                    &self.spaces,
                    &self.partner,
                    &self.store,
                    ctx,
                    &freeze,
                    &card_held,
                )
                .unwrap_or_else(|| Err(not_ported(Slice::Spaces)))
            }
            Slice::Transfers if ctx.call.path == "transfers.list" => self
                .activity_deps(ctx.now, |d| crate::activity::feed::transfers_list(d, ctx))
                .map(Some),
            Slice::Transfers => crate::transfers::router::answer(
                &self.transfers,
                &self.spaces,
                &self.partner,
                &self.store,
                ctx,
            )
            .unwrap_or_else(|| Err(not_ported(Slice::Transfers))),
            Slice::Global => crate::global::router::answer(
                &self.global,
                &self.transfers,
                &self.spaces,
                &self.partner,
                &self.store,
                ctx,
            )
            .unwrap_or_else(|| Err(not_ported(Slice::Global))),
            Slice::OpsDesk => crate::ops_desk::answer(
                &self.transfers,
                &self.spaces,
                &self.partner,
                &self.store,
                ctx,
            )
            .unwrap_or_else(|| Err(not_ported(Slice::OpsDesk))),
            Slice::Earn => {
                let user = ctx
                    .principal
                    .map(|p| p.user_id.as_str())
                    .unwrap_or_default();
                self.earn_deps(ctx.now, |d| {
                    crate::earn::router::answer(d, user, ctx.call.path, &ctx.input)
                })
                .map(|r| {
                    r.map(Some).map_err(|e| {
                        crate::errors::to_trpc(e, || {
                            service_kit::approvals::random_uuid().unwrap_or_default()
                        })
                    })
                })
                .unwrap_or_else(|| Err(not_ported(Slice::Earn)))
            }
            Slice::Cards => crate::cards::router::answer(
                &self.cards,
                &self.transfers,
                &self.spaces,
                &self.partner,
                &self.store,
                self.loans.prices.as_ref(),
                ctx,
            )
            .unwrap_or_else(|| Err(not_ported(Slice::Cards))),
            Slice::CardProgramme => self
                .with_moves(ctx, |m| {
                    crate::card_programme::router::answer(m, &self.card_programme, ctx)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::CardProgramme))),
            Slice::CardOps => self
                .card_moves(ctx)
                .or_else(|| self.cards_deps(ctx.now, |d| crate::card_ops_desk::answer(d, ctx)))
                .unwrap_or_else(|| Err(not_ported(Slice::CardOps))),
            Slice::Loans => {
                let user = ctx
                    .principal
                    .map(|p| p.user_id.as_str())
                    .unwrap_or_default();
                self.loans_deps(ctx.now, |d| {
                    crate::loans::router::answer(d, user, ctx.call.path, &ctx.input)
                })
                .map(|r| {
                    r.map(Some).map_err(|e| {
                        crate::errors::to_trpc(e, || {
                            service_kit::approvals::random_uuid().unwrap_or_default()
                        })
                    })
                })
                .unwrap_or_else(|| Err(not_ported(Slice::Loans)))
            }
            Slice::Ramps => self
                .ramps_deps(ctx.now, |d| crate::ramps::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::Ramps))),
            Slice::Automations => self
                .automations_deps(ctx.now, |d| crate::automations::router::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::Automations))),
            Slice::Bills => self
                .bills_deps(ctx.now, |d| crate::bills::router::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::Bills))),
            Slice::Activity => self
                .activity_deps(ctx.now, |d| crate::activity::answer(d, ctx))
                .unwrap_or_else(|| Err(not_ported(Slice::Activity))),
            Slice::Business => self
                .transfers_deps(|d| {
                    let d = crate::transfers::Deps { now: ctx.now, ..*d };
                    crate::business::router::answer(&d, ctx)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::Business))),
            Slice::BusinessTeam => self
                .transfers_deps(|d| {
                    let d = crate::transfers::Deps { now: ctx.now, ..*d };
                    let minutes = d.w.settings.business_invite_minutes.as_deref();
                    crate::business_team::router::answer(&d, ctx, minutes)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::BusinessTeam))),
            Slice::BusinessPayouts => self
                .transfers_deps(|d| {
                    let d = crate::transfers::Deps { now: ctx.now, ..*d };
                    crate::business::payouts::router::answer(&d, ctx)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::BusinessPayouts))),
            Slice::BusinessSpend => self
                .transfers_deps(|d| {
                    let d = crate::transfers::Deps { now: ctx.now, ..*d };
                    crate::business_spend::router::answer(&d, ctx)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::BusinessSpend))),
            Slice::PaymentDisputes => crate::payment_disputes::answer(&self.store, ctx)
                .or_else(|| {
                    crate::dispute_desk::answer(&self.store, self.transfers.approvals.as_ref(), ctx)
                })
                .unwrap_or_else(|| Err(not_ported(Slice::PaymentDisputes))),
        }
    }

    pub fn handle(&self, req: &Request<'_>) -> Response {
        let id = self.requests.next();
        self.handle_as(req, &id)
    }

    pub fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        self.handle_from(req, request_id, "")
    }

    pub fn reply_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Reply {
        if let Some(reply) = crate::ramps::onramp::page_reply(self, req) {
            return reply;
        }
        self.handle_from(req, request_id, peer).into()
    }

    pub fn handle_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Response {
        if let Some(res) = crate::test_age::answer(self, req, self.test_age_open) {
            return res;
        }
        if let Some(res) = crate::partner::tool_door::answer(
            self.partner.partner.as_ref(),
            req,
            peer,
            || self.service(req, BodyBind::Require),
            (self.now)(),
        ) {
            return res;
        }
        if let Some(partner) = self.partner.partner.as_ref() {
            let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
            let now = (self.now)();
            if let Some(res) = crate::partner::record::door(
                partner,
                req.method,
                path,
                peer,
                || rest::read_body(req),
                now,
            ) {
                return res;
            }
        }
        if let Some(res) = crate::ramps::onramp::doors(self, req, peer) {
            return res;
        }
        if let Some(res) = crate::card_ops_desk::record::door(self, req, peer) {
            return res;
        }
        if let Some(res) = rest::answer(self, req) {
            return res;
        }
        if let Some(res) = jobs::answer(self, req) {
            return res;
        }
        let Some((path, query)) = trpc::route(req.url) else {
            return trpc::route_not_found(req);
        };
        if let Some(res) = rest::trpc_media(req, self.dev) {
            return res;
        }
        match self.answer(req, &path, query) {
            Ok(data) => trpc::ok(data),
            Err(e) => trpc::render(&e, &path, request_id, "svc-bank", self.dev),
        }
    }

    pub(crate) fn service(&self, req: &Request<'_>, bind: BodyBind) -> Option<String> {
        self.services
            .service(req, bind, (self.now)().0.div_euclid(1000))
    }

    pub fn admit(
        &self,
        call: &Call,
        principal: Option<&Principal>,
        service: Option<&str>,
        region: &str,
    ) -> Result<(), TrpcError> {
        match call.access {
            Access::Public => Ok(()),
            Access::Job => match service {
                None => Err(unauthenticated_service()),
                Some("svc-bank") => Ok(()),
                Some(_) => Err(forbidden("ops job is callable only as svc-bank")),
            },
            Access::Service(listed) => match service {
                None => Err(unauthenticated_service()),
                Some(s) if listed.contains(&s) => Ok(()),
                Some(_) => Err(TrpcError::caused(
                    "FORBIDDEN",
                    "This service is not allowed to call this procedure",
                    "s2s.caller_forbidden",
                )),
            },
            Access::Scope(g) => {
                let Some(p) = principal else {
                    return Err(TrpcError::unauthenticated());
                };
                if g.person && service.is_some() {
                    return Err(forbidden(SESSION_REQUIRED));
                }
                access::require_scope(p, g.scope).map_err(TrpcError::guard)?;
                if let Some(tier) = g.tier {
                    access::require_tier(p, tier).map_err(TrpcError::guard)?;
                }
                if let Some(r) = g.region {
                    match r.kyc {
                        Some(k) => self
                            .jurisdiction
                            .check_module(region, &p.tier, k.module, k.min_tier),
                        None => self.jurisdiction.check_open(region),
                    }
                    .map_err(TrpcError::guard)?;
                }
                if let Some(code) = g.own_session
                    && (p.kid.is_some() || p.sub_account.is_some())
                {
                    return Err(forbidden(code));
                }
                Ok(())
            }
            Access::AnyScope { scopes, person } => {
                let Some(p) = principal else {
                    return Err(TrpcError::unauthenticated());
                };
                if person && service.is_some() {
                    return Err(forbidden(SESSION_REQUIRED));
                }
                let mut saw_mfa = false;
                for scope in scopes {
                    if !access::has_scope(&p.scopes, scope) {
                        continue;
                    }
                    match access::require_scope(p, scope) {
                        Ok(()) => return Ok(()),
                        Err(r) if r.code == "mfa.required" => saw_mfa = true,
                        Err(_) => {}
                    }
                }
                if saw_mfa {
                    return Err(TrpcError::plain(
                        "UNAUTHORIZED",
                        "A second factor is required",
                    ));
                }
                Err(TrpcError::guard(access::Refused {
                    message: format!("One of {} is required", scopes.join(", ")),
                    code: "scope.denied".to_owned(),
                }))
            }
        }
    }

    fn answer(
        &self,
        req: &Request<'_>,
        path: &str,
        query: &str,
    ) -> Result<Option<Json>, TrpcError> {
        if trpc::query_param(query, "batch").is_some() {
            return Err(TrpcError::plain(
                "BAD_REQUEST",
                "Batching is not served by svc-bank in Rust",
            ));
        }
        let Some(call) = call(path) else {
            return Err(trpc::no_procedure(path));
        };
        trpc::check_method(req.method, call.kind == Kind::Query, path)?;

        let now = (self.now)();
        let region = trpc::header(req, "x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let principal = edge::verify_with_opt(
            trpc::header(req, "x-intafaced-principal").as_deref(),
            trpc::header(req, "x-intafaced-principal-sig").as_deref(),
            self.secret.as_deref(),
            self.edge_key.as_ref(),
            now,
            &region,
        );
        let service = self.service(req, self.services.trpc_bind);
        self.admit(call, principal.as_ref(), service.as_deref(), &region)?;
        if self.test_partner_tools_only
            && call.kind == Kind::Mutation
            && call.path.starts_with("testPartner.")
        {
            return Err(crate::errors::to_trpc(
                crate::partner::refuse(
                    "bank.test_partner_tools_only",
                    "On this stack only its own tools fund or switch a person's TEST partner account.",
                ),
                String::new,
            ));
        }

        let raw = trpc::read_input(req, query)?;
        let input = match inputs::parse(path, raw.as_ref()) {
            Ok(Ok(v)) => v,
            Ok(Err(refused)) => return Err(TrpcError::plain("BAD_REQUEST", refused.message())),
            Err(broken) => return Err(TrpcError::plain("INTERNAL_SERVER_ERROR", broken)),
        };

        self.handle_call(&Ctx {
            call,
            input,
            principal: principal.as_ref(),
            region: &region,
            jurisdiction: &self.jurisdiction,
            now,
        })
    }
}

impl Door for BankDoor {
    fn next_request_id(&self) -> String {
        self.requests.next()
    }

    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        BankDoor::handle_as(self, req, request_id)
    }

    fn handle_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Response {
        BankDoor::handle_from(self, req, request_id, peer)
    }

    fn reply_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Reply {
        BankDoor::reply_from(self, req, request_id, peer)
    }

    fn status(&self, _req: &Request<'_>) -> Option<Response> {
        None
    }
}
