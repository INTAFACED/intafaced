use std::collections::BTreeMap;

use crate::edge::{self, EdgeKey, MIN_SECRET_LENGTH, Principal};
use crate::inputs;
use crate::json::Json;
use crate::tax::{Failure, TaxService};
use crate::zod;
use service_kit::access::{self, Jurisdiction};

use service_kit::server::{Door, RequestIds};
pub use service_kit::server::{Request, Response};
use service_kit::trpc::{self, TrpcError as Error};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Query,
    Mutation,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Access {
    Public,
    Scope(&'static str),
}

const PROCEDURES: [(&str, Kind, Access); 12] = [
    ("health", Kind::Query, Access::Public),
    ("lotBook", Kind::Query, Access::Scope("tax:read")),
    ("pnlOverTime", Kind::Query, Access::Scope("tax:read")),
    ("missingBasis", Kind::Query, Access::Scope("tax:read")),
    (
        "basisOverride.set",
        Kind::Mutation,
        Access::Scope("tax:write"),
    ),
    (
        "basisOverride.remove",
        Kind::Mutation,
        Access::Scope("tax:write"),
    ),
    ("setLotMethod", Kind::Mutation, Access::Scope("tax:write")),
    ("setDayMethod", Kind::Mutation, Access::Scope("tax:write")),
    ("pickSaleLot", Kind::Mutation, Access::Scope("tax:write")),
    (
        "setIncludeTransfers",
        Kind::Mutation,
        Access::Scope("tax:write"),
    ),
    ("exportPreview", Kind::Query, Access::Scope("tax:read")),
    ("exportPack", Kind::Mutation, Access::Scope("tax:read")),
];

pub fn callers() -> Vec<(&'static str, &'static str, &'static str)> {
    let mut out: Vec<_> = PROCEDURES
        .iter()
        .map(|(path, kind, access)| {
            let kind = if *kind == Kind::Query {
                "query"
            } else {
                "mutation"
            };
            let caller = if *access == Access::Public {
                "public"
            } else {
                "scope"
            };
            (*path, kind, caller)
        })
        .collect();
    out.sort_unstable();
    out
}

impl From<Failure> for Error {
    fn from(f: Failure) -> Error {
        match f {
            Failure::Refused(e) => Error {
                code: "PRECONDITION_FAILED",
                message: format!("{} — {}", e.code, e.message),
                intafaced_code: None,
                cause: Some(e.code.to_owned()),
                preview: None,
                spend: None,
            },
            Failure::Internal(message) => Error::plain("INTERNAL_SERVER_ERROR", message),
        }
    }
}

pub struct WireConfig {
    pub edge_secret: String,
    pub env: BTreeMap<String, String>,
    pub tax: TaxService,
}

pub struct Wire {
    secret: Option<String>,
    jurisdiction: Jurisdiction,
    dev: bool,
    prod_posture: bool,
    tax: TaxService,
    requests: RequestIds,
    edge_key: Option<EdgeKey>,
}

impl Wire {
    pub fn new(config: WireConfig) -> Result<Wire, String> {
        Self::new_with_edge_key(config, None)
    }

    /// Build the wire with an optional Ed25519 public key so the service can boot without `EDGE_PRINCIPAL_SECRET`.
    /// In production posture, once `edge_key` is set, any legacy HMAC secret is dropped.
    pub fn new_with_edge_key(
        config: WireConfig,
        edge_key: Option<EdgeKey>,
    ) -> Result<Wire, String> {
        let has_secret = !config.edge_secret.is_empty();
        if (has_secret && config.edge_secret.chars().count() < MIN_SECRET_LENGTH)
            || (!has_secret && edge_key.is_none())
        {
            return Err(format!(
                "svc-tax: EDGE_PRINCIPAL_SECRET must be at least {MIN_SECRET_LENGTH} characters to mount /trpc. \
                 Without it the principal header is caller-controlled and every scope check is decorative (§9)."
            ));
        }
        let prod_posture = service_kit::posture::is_production_posture(&config.env);
        let secret = if has_secret && !(edge_key.is_some() && prod_posture) {
            Some(config.edge_secret)
        } else {
            None
        };
        Ok(Wire {
            secret,
            jurisdiction: Jurisdiction::from_env(&config.env)?,
            dev: config.env.get("NODE_ENV").map(String::as_str) != Some("production"),
            prod_posture,
            tax: config.tax,
            requests: RequestIds::new(),
            edge_key,
        })
    }

    pub fn trusts_edge_key(&self) -> bool {
        self.edge_key.is_some()
    }

    pub fn with_edge_key(mut self, key: EdgeKey) -> Wire {
        if self.prod_posture {
            self.secret = None;
        }
        self.edge_key = Some(key);
        self
    }

    pub fn next_request_id(&self) -> String {
        self.requests.next()
    }

    pub fn handle(&self, req: &Request<'_>) -> Response {
        let request_id = self.next_request_id();
        self.handle_as(req, &request_id)
    }

    pub fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        let Some((path, query)) = trpc::route(req.url) else {
            return trpc::route_not_found(req);
        };
        match self.call(req, &path, query) {
            Ok(data) => trpc::ok(Some(data)),
            Err(e) => trpc::render(&e, &path, request_id, "svc-tax", self.dev),
        }
    }

    fn call(&self, req: &Request<'_>, path: &str, query: &str) -> Result<Json, Error> {
        if trpc::query_param(query, "batch").is_some() {
            return Err(Error::plain(
                "BAD_REQUEST",
                "Batching is not served by svc-tax in Rust",
            ));
        }
        let Some((_, kind, guard)) = PROCEDURES.iter().find(|(p, _, _)| *p == path) else {
            return Err(trpc::no_procedure(path));
        };
        trpc::check_method(req.method, *kind == Kind::Query, path)?;

        let region = trpc::header(req, "x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let principal = edge::verify_with_opt(
            trpc::header(req, "x-intafaced-principal").as_deref(),
            trpc::header(req, "x-intafaced-principal-sig").as_deref(),
            self.secret.as_deref(),
            self.edge_key.as_ref(),
            self.tax.now(),
            &region,
        );

        let principal: Principal = match guard {
            Access::Public => {
                return Ok(Json::obj([
                    ("ok", Json::Bool(true)),
                    ("service", Json::str("svc-tax")),
                ]));
            }
            Access::Scope(scope) => {
                let Some(p) = principal else {
                    return Err(Error::unauthenticated());
                };
                access::require_scope(&p, scope).map_err(Error::guard)?;
                self.jurisdiction
                    .check_open(&region)
                    .map_err(Error::guard)?;
                p
            }
        };

        let input = trpc::read_input(req, query)?;
        self.dispatch(path, &principal, &region, input.as_ref())
    }

    fn dispatch(
        &self,
        path: &str,
        who: &Principal,
        region: &str,
        input: Option<&Json>,
    ) -> Result<Json, Error> {
        let bad = |issues: Vec<zod::Issue>| Error::plain("BAD_REQUEST", zod::message(&issues));
        let user = who.user_id.as_str();
        let out = match path {
            "lotBook" => {
                let method = inputs::lot_book(input).map_err(bad)?;
                self.tax.lot_book(user, method.as_deref()).map(|b| b.json())
            }
            "missingBasis" => {
                let method = inputs::lot_book(input).map_err(bad)?;
                self.tax.missing_basis(user, method.as_deref())
            }
            "pnlOverTime" => self
                .tax
                .pnl_over_time(user, &inputs::pnl_over_time(input).map_err(bad)?),
            "basisOverride.set" => self
                .tax
                .basis_override_set(user, &inputs::basis_override_set(input).map_err(bad)?),
            "basisOverride.remove" => self
                .tax
                .basis_override_remove(user, &inputs::basis_override_remove(input).map_err(bad)?),
            "setLotMethod" => self
                .tax
                .set_lot_method(user, &inputs::set_lot_method(input).map_err(bad)?),
            "setDayMethod" => self
                .tax
                .set_day_method(user, &inputs::set_day_method(input).map_err(bad)?),
            "pickSaleLot" => self
                .tax
                .pick_sale_lot(user, &inputs::pick_sale_lot(input).map_err(bad)?),
            "setIncludeTransfers" => self
                .tax
                .set_include_transfers(user, inputs::set_include_transfers(input).map_err(bad)?),
            "exportPreview" | "exportPack" => {
                let i = inputs::export(input).map_err(bad)?;
                let export = self.tax.export(user, region, &i.lot_method, i.complete);
                export.map(|x| {
                    if path == "exportPack" {
                        x.pack()
                    } else {
                        x.preview()
                    }
                })
            }
            _ => Err(Failure::Internal(format!("no handler for {path}"))),
        };
        out.map_err(Error::from)
    }
}

impl Door for Wire {
    fn next_request_id(&self) -> String {
        Wire::next_request_id(self)
    }

    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        Wire::handle_as(self, req, request_id)
    }
}
