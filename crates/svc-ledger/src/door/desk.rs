use service_kit::edge::Principal;
use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::Response;

use super::{LedgerDoor, Route};
use crate::desk::{
    self, Actor, BOOKING_RECORD_MISSING, LOOKUP_UNRECORDED, ReadError, TRACE_INCONSISTENT,
    TX_NOT_FOUND,
};
use crate::errors;

const LOOKUP_UNAVAILABLE: &str = "ledger.lookup_unavailable";

fn respond((status, body): (u16, Json)) -> Response {
    Response {
        status,
        body: body.compact(),
    }
}

fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).as_str().unwrap_or_default()
}

impl LedgerDoor {
    pub(super) fn desk_door(
        &self,
        route: &Route,
        operator: &Principal,
        input: &Value,
        request_id: &str,
    ) -> Response {
        let actor = Actor {
            actor_id: &operator.user_id,
            request_id: Some(request_id),
        };
        let store = &self.cfg.store;
        let read = match route.path {
            "/operator/transactions/:txId" => {
                desk::operator_tx_get(store, actor, text(input, "txId"))
            }
            "/operator/trace" => desk::operator_trace(store, actor, text(input, "businessKey")),
            "/operator/transactions" => desk::operator_tx_list(store, actor, input),
            "/operator/accounts" => desk::operator_account_search(store, actor, input),
            _ => desk::read_stats(store).map_err(ReadError::Read),
        };
        match read {
            Ok(answer) => respond((200, answer)),
            Err(e) => self.lookup_failed(operator, e),
        }
    }

    fn lookup_failed(&self, operator: &Principal, e: ReadError) -> Response {
        let actor = || vec![("actor", Json::str(operator.user_id.clone()))];
        let e = match e {
            ReadError::Unrecorded(_) => {
                self.cfg
                    .log
                    .error(actor(), "operator lookup refused: access row not written");
                return respond(errors::operator_coded(
                    503,
                    "The lookup could not be recorded, so it was not read.",
                    LOOKUP_UNRECORDED,
                ));
            }
            ReadError::Read(e) => e,
        };
        match e.code.as_deref() {
            Some(TX_NOT_FOUND) => respond(errors::operator_coded(
                404,
                "No transaction has that id.",
                TX_NOT_FOUND,
            )),
            Some(code @ (TRACE_INCONSISTENT | BOOKING_RECORD_MISSING)) => {
                self.cfg.log.error(
                    actor(),
                    "operator lookup: the book answered a transaction it cannot account for",
                );
                let message = if code == TRACE_INCONSISTENT {
                    "The book answered a transaction booked under another key."
                } else {
                    "The book answered a transaction with no row in its log."
                };
                respond(errors::operator_coded(500, message, code))
            }
            _ => {
                self.cfg
                    .log
                    .error(actor(), "operator lookup failed after it was recorded");
                respond(errors::operator_coded(
                    503,
                    "The ledger could not answer this lookup. Try again.",
                    LOOKUP_UNAVAILABLE,
                ))
            }
        }
    }
}
