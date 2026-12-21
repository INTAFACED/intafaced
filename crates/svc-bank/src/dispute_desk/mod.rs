//! The support desk for disputes on personal payments (journey J-pay-19, slice PP-disputes-safety-08): the agent's
//! queue of cases waiting for INTAFACED's review, beside a count of the personal sends held on their own desk
//! (`ops.heldSends`, unchanged); the case workspace with both sides' statements, evidence, offers and timeline; a
//! question to one party; and the agent's decision, taken through the case's own decide step.
//!
//! The desk moves no money: a temporary credit and a reversal are other slices'. The owner's queue time, reply time and
//! the limit on what one agent decides alone are rows in `bank.payment_dispute_desk_terms` and
//! `bank.payment_dispute_decision_limits`, empty until published; a call that needs one refuses with its own code.
//! No agent works a case on their own payment, the first decider does not decide its appeal, and a case above the
//! agent's limit takes an identity-issued approval, as every bank ops approval does (a founder pair), asked by this
//! agent and given by a second person who is not a party.

pub mod rules;
pub mod store;

use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::partner::refuse;
use crate::payment_disputes::machine::Side;
use crate::payment_disputes::statement;
use crate::transfers::Approvals;
pub use rules::Refused;

pub const TERMS_UNSET: &str = "bank.dispute_desk_terms_unset";

pub fn terms_unset() -> Refusal {
    refuse(
        TERMS_UNSET,
        "No time for the desk to decide a case or for a party to answer a question is published, so the dispute desk is closed (bank.dispute_desk_terms_unset)",
    )
}

pub fn refusal(r: Refused) -> Refusal {
    match r {
        Refused::PartyAgent => refuse(
            "bank.dispute_desk_party_agent",
            "An agent does not work a case on a payment they sent or received (bank.dispute_desk_party_agent)",
        ),
        Refused::NotOnDesk(s) => refuse(
            "bank.dispute_desk_not_on_desk",
            format!(
                "The case is {}, so it is not waiting for the desk (bank.dispute_desk_not_on_desk)",
                s.name()
            ),
        ),
        Refused::SameAgent => refuse(
            "bank.dispute_desk_same_agent",
            "The agent who made the first decision does not decide its appeal (bank.dispute_desk_same_agent)",
        ),
        Refused::AskOpen => refuse(
            "bank.dispute_desk_ask_open",
            "A question to this party is still waiting for an answer (bank.dispute_desk_ask_open)",
        ),
        Refused::AskLimit => refuse(
            "bank.dispute_desk_ask_limit",
            format!(
                "The desk asks at most {} questions on one case (bank.dispute_desk_ask_limit)",
                rules::ASKS_MAX
            ),
        ),
        Refused::SecondPerson => refuse(
            "bank.dispute_desk_second_person",
            "This case is above what one agent decides alone: another person, not a party, approves this agent's decision (bank.dispute_desk_second_person)",
        ),
        Refused::CaseMoved => refuse(
            "bank.dispute_desk_case_moved",
            "The case changed while this decision was being taken, so nothing was decided: read the case again and decide what it is now waiting for (bank.dispute_desk_case_moved)",
        ),
    }
}

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn handle(
    store: &Store,
    approvals: &dyn Approvals,
    ctx: &Ctx<'_>,
) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    let d = store::Deps {
        store,
        now: ctx.now,
        approvals,
    };
    let case_id = text(input, "caseId");
    Some(match ctx.call.path {
        "ops.paymentDisputeDesk" => store::queue(&d, user, input.get("limit").as_whole()),
        "ops.paymentDisputeCase" => store::workspace(&d, user, case_id),
        "ops.paymentDisputeAsk" => store::ask(
            &d,
            user,
            case_id,
            text(input, "party"),
            text(input, "question"),
            text(input, "askKey"),
        ),
        "ops.paymentDisputeDecide" => {
            statement(input.get("reason").as_str(), true).and_then(|reason| {
                let side = if text(input, "outcome") == "sender" {
                    Side::Sender
                } else {
                    Side::Recipient
                };
                store::decide(&d, user, case_id, side, reason, input)
            })
        }
        "paymentDisputes.questions" => store::questions(store, ctx.now, user, case_id),
        _ => return None,
    })
}

pub fn answer(
    store: &Store,
    approvals: &dyn Approvals,
    ctx: &Ctx<'_>,
) -> Option<Result<Option<Json>, TrpcError>> {
    let out = handle(store, approvals, ctx)?;
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    // Catches: a desk refusal whose code is missing from errors_table, which refuse() turns into an untyped 500; codes
    // are strings, so the compiler cannot see it.
    #[test]
    fn every_desk_refusal_is_a_declared_bank_code_that_names_itself() {
        use crate::payment_disputes::machine::Status;
        let all = [
            Refused::PartyAgent,
            Refused::NotOnDesk(Status::Contested),
            Refused::SameAgent,
            Refused::AskOpen,
            Refused::AskLimit,
            Refused::SecondPerson,
            Refused::CaseMoved,
        ];
        let mut codes = std::collections::BTreeSet::new();
        for made in all.into_iter().map(refusal).chain([terms_unset()]) {
            let Refusal::Bank(e) = &made else {
                panic!("no bank code: {made:?}")
            };
            let c = e.row.code.to_owned();
            assert!(c.starts_with("bank.dispute_desk_"), "{c}");
            assert!(e.wire_message().contains(&c), "{c} names itself");
            codes.insert(c);
        }
        assert_eq!(codes.len(), 8, "each refusal has its own code");
        for c in [
            "bank.dispute_decision_limit_unset",
            "bank.dispute_desk_question_invalid",
            "bank.dispute_desk_ask_conflict",
            "bank.dispute_desk_limit_invalid",
        ] {
            assert!(
                crate::errors::BankError::new(c, "m").is_some(),
                "{c} is declared"
            );
        }
    }
}
