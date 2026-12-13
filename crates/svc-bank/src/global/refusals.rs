use service_kit::trpc::TrpcError;

use crate::errors::Refusal;

pub const PSP_BLOCKER: &str = "socket.psp-partners";

pub struct Row {
    pub code: &'static str,
    pub http: &'static str,
    pub message: &'static str,
    pub blocker: Option<&'static str>,
    pub detail: bool,
}

const BILLS_UNUSABLE: &str = "The bill-pay provider answered in a shape this service will not coerce into a biller, an amount due or a payment.";
const NO_BILL: &str = "No such bill.";
const NO_SPACE: &str = "No such space.";
const NO_LIMIT: &str = "Page size was omitted. Blank is not a default page. Pass a limit.";
const INSUFFICIENT: &str = "Insufficient funds";
const GLOBAL_UNUSABLE: &str = "The global-send provider answered in a shape this service will not coerce into a rate or a payment.";

const fn plain(code: &'static str, http: &'static str, message: &'static str) -> Row {
    Row {
        code,
        http,
        message,
        blocker: None,
        detail: false,
    }
}

const fn psp(code: &'static str, http: &'static str, message: &'static str) -> Row {
    Row {
        blocker: Some(PSP_BLOCKER),
        ..plain(code, http, message)
    }
}

/// A row whose caller may replace the sentence with a precise one.
const fn detailed(code: &'static str, http: &'static str, message: &'static str) -> Row {
    Row {
        detail: true,
        ..plain(code, http, message)
    }
}

pub const ROWS: &[Row] = &[
    psp(
        "bank.bills_directory_unset",
        "PRECONDITION_FAILED",
        "Biller search is socket.psp-partners. No directory was queried and no biller was invented.",
    ),
    psp(
        "bank.bills_lookup_unset",
        "PRECONDITION_FAILED",
        "Bill lookup is socket.psp-partners. No amount due, due date or payee name is invented.",
    ),
    psp(
        "bank.bills_psp_unset",
        "PRECONDITION_FAILED",
        "Bill pay is socket.psp-partners — a bank/PSP partner and money-transmission permission, not inventable code. Nothing was posted.",
    ),
    psp(
        "bank.bills_rail_refused",
        "PRECONDITION_FAILED",
        "The bill-pay rail refused this payment. Nothing remains posted.",
    ),
    psp(
        "bank.bills_directory_unusable",
        "SERVICE_UNAVAILABLE",
        BILLS_UNUSABLE,
    ),
    psp(
        "bank.bills_lookup_unusable",
        "SERVICE_UNAVAILABLE",
        BILLS_UNUSABLE,
    ),
    psp(
        "bank.bills_rail_unusable",
        "SERVICE_UNAVAILABLE",
        BILLS_UNUSABLE,
    ),
    psp(
        "bank.bills_outcome_unknown",
        "SERVICE_UNAVAILABLE",
        "Bill pay did not get a definite answer from the rail. Retry the same idempotency key. Do not start a second payment.",
    ),
    plain(
        "bank.bills_reference_unknown",
        "NOT_FOUND",
        "This biller does not have that reference.",
    ),
    plain(
        "bank.bills_conflict",
        "CONFLICT",
        "This idempotency key was already used for a different bill payment.",
    ),
    plain("bank.bills_not_found", "NOT_FOUND", NO_BILL),
    plain("bank.bill_recurring_not_found", "NOT_FOUND", NO_BILL),
    plain("bank.bills_space_not_found", "NOT_FOUND", NO_SPACE),
    plain("bank.global_space_not_found", "NOT_FOUND", NO_SPACE),
    plain("bank.bills_list_limit_unset", "BAD_REQUEST", NO_LIMIT),
    plain(
        "bank.bills_cursor_invalid",
        "BAD_REQUEST",
        "That bills cursor cannot be read.",
    ),
    plain(
        "bank.bill_recurring_inactive",
        "PRECONDITION_FAILED",
        "This recurring bill is not active.",
    ),
    detailed("bank.bills_insufficient_funds", "BAD_REQUEST", INSUFFICIENT),
    plain(
        "bank.payee_controls_unset",
        "PRECONDITION_FAILED",
        "The owner has not published the payee controls, so no send can be checked against them. Nothing was posted.",
    ),
    plain(
        "bank.payee_blocked",
        "PRECONDITION_FAILED",
        "This payment cannot be sent to that recipient. Nothing was posted.",
    ),
    plain(
        "bank.exchange_allowance_unset",
        "PRECONDITION_FAILED",
        "The owner has not published the exchange payment allowance, so no send can be checked against it. Nothing was posted.",
    ),
    plain(
        "bank.exchange_allowance_exceeded",
        "PRECONDITION_FAILED",
        "This payment is above what can be sent to that recipient right now. Nothing was posted.",
    ),
    plain(
        "bank.transfer_settled",
        "PRECONDITION_FAILED",
        "This send has already left, so it can no longer be held.",
    ),
    plain(
        "bank.transfer_not_holdable",
        "PRECONDITION_FAILED",
        "This send is not in a state that can be held.",
    ),
    plain(
        "bank.global_send_cancelled",
        "PRECONDITION_FAILED",
        "This send was cancelled: it stayed on hold past the owner’s window, or its customer cancelled it. Nothing was posted.",
    ),
    plain(
        "bank.global_send_not_cancellable",
        "PRECONDITION_FAILED",
        "Only a send on hold, with nothing sent, can be cancelled.",
    ),
    plain(
        "bank.receipt_not_ready",
        "PRECONDITION_FAILED",
        "A receipt is made once the send has left the account.",
    ),
    plain(
        "bank.receipt_signing_unset",
        "PRECONDITION_FAILED",
        "No receipt signing key is configured, so no receipt is made.",
    ),
    plain(
        "bank.global_not_returnable",
        "PRECONDITION_FAILED",
        "Only a send that has left can be recorded as returned by the rail.",
    ),
    plain(
        "bank.global_return_conflict",
        "CONFLICT",
        "This send was already recorded as returned with a different reference, or that reference belongs to another send.",
    ),
    plain(
        "bank.global_not_returned",
        "PRECONDITION_FAILED",
        "Only a send the rail returned can be refunded.",
    ),
    plain(
        "bank.refund_same_operator",
        "FORBIDDEN",
        "A return must be refunded by someone other than the person who recorded it.",
    ),
    plain(
        "bank.refund_fee_unset",
        "PRECONDITION_FAILED",
        "The owner has not published the refund fee, so nothing is refunded. A zero fee is not assumed.",
    ),
    plain(
        "bank.refund_fee_unsupported",
        "PRECONDITION_FAILED",
        "A refund fee other than zero has no fee entry in this build, so nothing is refunded rather than dropping the fee.",
    ),
    plain(
        "bank.refund_rail_changed",
        "PRECONDITION_FAILED",
        "This send left on a payout rail that is not the one connected now, so it is not refunded from here. Nothing was posted.",
    ),
    plain(
        "bank.refund_already_reversed",
        "CONFLICT",
        "This send was already turned back to its sender before it was returned, so the refund is not posted or recorded again.",
    ),
    plain(
        "bank.global_not_recallable",
        "PRECONDITION_FAILED",
        "Only a send that has left, and has not come back, can be asked back.",
    ),
    plain(
        "bank.hold_not_found",
        "NOT_FOUND",
        "No open hold on this send.",
    ),
    plain(
        "bank.hold_conflict",
        "CONFLICT",
        "This send already has a hold, or this key was used for a different hold.",
    ),
    plain(
        "bank.release_same_operator",
        "FORBIDDEN",
        "A hold must be released by someone other than the person who placed it.",
    ),
    plain(
        "bank.proof_limits_unset",
        "PRECONDITION_FAILED",
        "The owner has not published which file types and sizes can be uploaded, so no upload is accepted.",
    ),
    plain(
        "bank.proof_type_not_allowed",
        "BAD_REQUEST",
        "That file type is not accepted.",
    ),
    plain(
        "bank.proof_too_large",
        "BAD_REQUEST",
        "That file is larger than the limit.",
    ),
    plain(
        "bank.proof_invalid",
        "BAD_REQUEST",
        "That file could not be read.",
    ),
    plain(
        "bank.proof_not_requested",
        "PRECONDITION_FAILED",
        "No document has been asked for on this send.",
    ),
    plain(
        "bank.proof_already_uploaded",
        "CONFLICT",
        "A document was already uploaded and is being reviewed.",
    ),
    plain(
        "bank.link_reference_conflict",
        "CONFLICT",
        "That reference is already linked to a different send.",
    ),
    plain(
        "bank.personal_pay_request_invalid",
        "BAD_REQUEST",
        "That bill or send request is not usable.",
    ),
    psp(
        "bank.global_corridors_unset",
        "PRECONDITION_FAILED",
        "Corridor catalogue is socket.psp-partners. No country, delivery method, limit or cut-off is invented.",
    ),
    psp(
        "bank.global_corridors_unusable",
        "SERVICE_UNAVAILABLE",
        "The corridor provider answered in a shape this service will not coerce into a catalogue.",
    ),
    psp(
        "bank.global_corridor_unknown",
        "PRECONDITION_FAILED",
        "That country, currency and delivery method are not in the corridor catalogue.",
    ),
    detailed(
        "bank.global_amount_outside_corridor",
        "PRECONDITION_FAILED",
        "That amount is outside the smallest and largest send for this destination.",
    ),
    psp(
        "bank.global_fx_unset",
        "PRECONDITION_FAILED",
        "No exchange rate is available. The rate source is socket.psp-partners, a rate counterparty. This service does not invent a rate, a fee or a receive amount.",
    ),
    psp(
        "bank.global_fx_unusable",
        "SERVICE_UNAVAILABLE",
        GLOBAL_UNUSABLE,
    ),
    psp(
        "bank.global_payout_unusable",
        "SERVICE_UNAVAILABLE",
        GLOBAL_UNUSABLE,
    ),
    plain(
        "bank.global_quote_expired",
        "PRECONDITION_FAILED",
        "The rate lock ran out before this send was confirmed. Get a new quote. Nothing was posted.",
    ),
    plain(
        "bank.global_quote_required",
        "PRECONDITION_FAILED",
        "A send is paid at a locked rate: get a quote and confirm the send on it. Nothing was posted.",
    ),
    plain("bank.global_quote_not_found", "NOT_FOUND", "No such quote."),
    plain(
        "bank.global_quote_mismatch",
        "BAD_REQUEST",
        "That quote was for another amount, asset or currency. Get a quote for this send. Nothing was posted.",
    ),
    plain(
        "bank.global_quote_used",
        "CONFLICT",
        "That quote already paid a send. Get a new quote for another send.",
    ),
    psp(
        "bank.global_payout_unset",
        "PRECONDITION_FAILED",
        "Global send is socket.psp-partners — a payout partner and money-transmission permission, not inventable code. Nothing was posted.",
    ),
    Row {
        blocker: Some("rail.bank"),
        detail: false,
        ..plain(
            "bank.global_payout_uncovered",
            "PRECONDITION_FAILED",
            "No payout partner pays out to this destination: rail.bank. Nothing was posted.",
        )
    },
    psp(
        "bank.global_payout_refused",
        "PRECONDITION_FAILED",
        "The payout rail refused this send. Nothing remains posted.",
    ),
    plain(
        "bank.global_travel_rule_undecided",
        "PRECONDITION_FAILED",
        "Travel-rule data for a global send has not been decided by Nitro/Phantom. Nothing was posted.",
    ),
    plain(
        "bank.global_travel_rule_incomplete",
        "PRECONDITION_FAILED",
        "The recorded travel-rule decision requires fields this send did not include. Nothing was posted.",
    ),
    plain(
        "bank.send_field_rules_unset",
        "PRECONDITION_FAILED",
        "The owner has not published what a send needs for purpose, source of funds and reference. Nothing was posted.",
    ),
    plain(
        "bank.reference_rules_unset",
        "PRECONDITION_FAILED",
        "The owner has not published a reference length for this rail and country. Nothing was posted.",
    ),
    detailed(
        "bank.reference_too_long",
        "BAD_REQUEST",
        "The reference is longer than this rail allows.",
    ),
    plain(
        "bank.send_purpose_required",
        "BAD_REQUEST",
        "Sends to this currency need a purpose. Nothing was posted.",
    ),
    plain(
        "bank.source_of_funds_required",
        "BAD_REQUEST",
        "A send of this size needs a source of funds. Nothing was posted.",
    ),
    psp(
        "bank.global_outcome_unknown",
        "SERVICE_UNAVAILABLE",
        "Global send did not get a definite answer from the rail. Retry the same idempotency key. Do not start a second send.",
    ),
    plain(
        "bank.global_conflict",
        "CONFLICT",
        "This idempotency key was already used for a different global send or recipient.",
    ),
    plain("bank.global_not_found", "NOT_FOUND", "No such send."),
    plain(
        "bank.global_recipient_not_found",
        "NOT_FOUND",
        "No such recipient.",
    ),
    plain("bank.global_list_limit_unset", "BAD_REQUEST", NO_LIMIT),
    plain(
        "bank.global_cursor_invalid",
        "BAD_REQUEST",
        "That global-send cursor cannot be read.",
    ),
    plain(
        "bank.global_account_format_invalid",
        "BAD_REQUEST",
        "That account is not an IBAN, an IFSC, or a 6 to 17 digit account number. Format only — this is not a bank lookup.",
    ),
    plain(
        "bank.global_bic_format_invalid",
        "BAD_REQUEST",
        "That BIC is not 8 or 11 characters in ISO 9362 shape. This is not a directory lookup.",
    ),
    detailed(
        "bank.global_insufficient_funds",
        "BAD_REQUEST",
        INSUFFICIENT,
    ),
];

const FALLBACK: (&str, &str) = ("Personal pay could not complete.", "SERVICE_UNAVAILABLE");

fn row(code: &str) -> Option<&'static Row> {
    ROWS.iter().find(|r| r.code == code)
}

pub fn blocker(code: &str) -> Option<&'static str> {
    row(code).and_then(|r| r.blocker)
}

pub fn pay(code: &str, detail: Option<&str>) -> Refusal {
    let (message, http) = match row(code) {
        Some(r) => (
            match detail {
                Some(d) if r.detail => d.to_owned(),
                _ => r.message.to_owned(),
            },
            r.http,
        ),
        None => (FALLBACK.0.to_owned(), FALLBACK.1),
    };
    Refusal::Trpc(TrpcError::caused(http, format!("{message} ({code})"), code))
}

pub fn refuse(code: &str) -> Refusal {
    pay(code, None)
}

pub fn code_of(r: &Refusal) -> Option<&str> {
    match r {
        Refusal::Trpc(e) => e.cause.as_deref(),
        Refusal::Bank(e) => Some(e.row.code),
        Refusal::Other(_) => None,
    }
}

pub fn guard(r: Refusal) -> TrpcError {
    match r {
        Refusal::Trpc(e) => e,
        Refusal::Bank(e) => {
            let code = e.row.code;
            if code == "bank.space_archived"
                || code == "bank.space_locked"
                || code.starts_with("bank.step_up_")
            {
                TrpcError::caused(
                    "PRECONDITION_FAILED",
                    format!("{} ({code})", e.message),
                    code,
                )
            } else {
                TrpcError::caused("INTERNAL_SERVER_ERROR", "Bank operation failed", code)
            }
        }
        Refusal::Other(_) => TrpcError::plain("INTERNAL_SERVER_ERROR", "Bank operation failed"),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic, reason = "a test")]
    use super::*;

    #[test]
    fn a_refusal_is_its_sentence_and_code_with_the_code_as_cause() {
        let Refusal::Trpc(e) = refuse("bank.global_not_found") else {
            panic!()
        };
        assert_eq!(
            (e.code, e.message.as_str()),
            ("NOT_FOUND", "No such send. (bank.global_not_found)")
        );
        assert_eq!(e.cause.as_deref(), Some("bank.global_not_found"));
        let Refusal::Trpc(e) = pay("bank.reference_too_long", Some("At most 12.")) else {
            panic!()
        };
        assert_eq!(e.message, "At most 12. (bank.reference_too_long)");
        let Refusal::Trpc(e) = pay("bank.global_not_found", Some("ignored")) else {
            panic!()
        };
        assert_eq!(e.message, "No such send. (bank.global_not_found)");
        let Refusal::Trpc(e) = refuse("bank.nope") else {
            panic!()
        };
        assert_eq!(
            (e.code, e.message.as_str()),
            (
                "SERVICE_UNAVAILABLE",
                "Personal pay could not complete. (bank.nope)"
            )
        );
        assert_eq!(blocker("bank.global_payout_uncovered"), Some("rail.bank"));
        assert_eq!(blocker("bank.global_fx_unset"), Some(PSP_BLOCKER));
        assert_eq!(blocker("bank.payee_blocked"), None);
    }
}
