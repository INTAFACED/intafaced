use service_kit::edge::Principal;
use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::Response;

use super::LedgerDoor;
use crate::approval::Refused;
use crate::assets::{self, EDIT_STALE, OPERATION_CONFLICT, Refusal};
use crate::errors::{self, Failure, REGISTRY_REFUSALS};

fn reply((status, body): (u16, Json)) -> Response {
    Response {
        status,
        body: body.compact(),
    }
}

fn service_failed(e: Refusal) -> Response {
    reply(errors::http_error(&match e {
        Refusal::Coded { code, message } => Failure::Ledger { code, message },
        Refusal::Zod(message) => Failure::Zod(message),
        Refusal::Approval(_) | Refusal::Store(_) => Failure::Fault,
    }))
}

fn operator_failed(e: Refusal) -> Response {
    reply(match e {
        Refusal::Approval(Refused::Coded { message, code }) => {
            errors::operator_coded(400, &message, &code)
        }
        Refusal::Approval(Refused::Thrown(message)) | Refusal::Zod(message) => {
            errors::operator_failed(&message)
        }
        Refusal::Coded { code, message } => coded(&code, &message),
        Refusal::Store(e) => match e.code.as_deref() {
            Some(code) if code.starts_with("ledger.") => coded(code, &e.message),
            _ => errors::operator_failed(&e.message),
        },
    })
}

fn coded(code: &str, message: &str) -> (u16, Json) {
    if code == EDIT_STALE || code == OPERATION_CONFLICT {
        errors::operator_coded(409, message, code)
    } else if REGISTRY_REFUSALS.contains(&code) {
        errors::operator_coded(400, message, code)
    } else {
        errors::operator_failed(message)
    }
}

fn ok(body: Json) -> Response {
    reply((200, body))
}

impl LedgerDoor {
    pub(super) fn assets_service(&self, door: &str, body: Value) -> Response {
        let out = match door {
            "assetsList" => {
                let input = match body {
                    Value::Undefined | Value::Null => Value::Object(Vec::new()),
                    other => other,
                };
                assets::list(&self.cfg.store, input)
                    .map(|rows| Json::Object(vec![("assets".to_owned(), Json::Array(rows))]))
            }
            _ => assets::get(&self.cfg.store, body),
        };
        out.map_or_else(service_failed, ok)
    }

    pub(super) fn assets_operator(
        &self,
        path: &str,
        operator: &Principal,
        body: &Value,
    ) -> Response {
        if path == "/operator/assets" {
            return assets::operator_list(&self.cfg.store)
                .map(|rows| Json::Object(vec![("assets".to_owned(), Json::Array(rows))]))
                .map_err(Refusal::Store)
                .map_or_else(operator_failed, ok);
        }
        match assets::apply_edit(
            &self.cfg.store,
            &*self.cfg.approvals,
            &operator.user_id,
            body,
        ) {
            Ok(asset) => {
                self.cfg.log.warn(
                    vec![
                        ("actor", Json::str(operator.user_id.clone())),
                        ("assetId", asset.get("id").cloned().unwrap_or(Json::Null)),
                        (
                            "revision",
                            asset.get("revision").cloned().unwrap_or(Json::Null),
                        ),
                    ],
                    "LEDGER ASSET EDIT applied",
                );
                ok(asset)
            }
            Err(e) => operator_failed(e),
        }
    }
}
