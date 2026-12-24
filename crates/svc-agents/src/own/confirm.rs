//! A looser spending limit of an agent, and the first limits that let it spend, need the person's own confirmation, bound
//! to the values that stand and the new ones. A tighter limit needs none. `ownAgentLimitsStepUpFields` in
//! `packages/contracts` names the same fields.

use service_kit::approvals::{
    ConsumeError, ConsumeInput, IdentityClient, PrincipalBinding, customer_payload_hash,
    identity_code,
};
use service_kit::money::{Amount, format_amount, js_trim};

use super::OwnRefusal;

pub const SCOPE: &str = "agents.step_up.own.limits";
pub const REQUIRED: &str = "identity.step_up_required";
pub const UNAVAILABLE: &str = "identity.step_up_unavailable";

const LIMITS: [&str; 5] = [
    "perSessionCap",
    "perCall",
    "perSession",
    "perPeriod",
    "hardLimit",
];
const NO_LIMIT: &str = "none";
const APPROVAL_ID_MAX: usize = 128;

pub struct Change {
    limit: &'static str,
    from: Option<Amount>,
    to: String,
    loosens: bool,
}

impl Change {
    /// A limit without a value lets the agent spend nothing, so its first value is a looser one unless it is zero.
    pub fn raised(limit: &'static str, from: Option<Amount>, to: Amount) -> Change {
        Change {
            limit,
            from,
            to: format_amount(to),
            loosens: to > from.unwrap_or(Amount::ZERO),
        }
    }

    /// A cap alone lets the agent spend nothing: it only holds down the three limits, so the first one is free. It can be
    /// cleared, and the next one is measured against the last cap there was.
    pub fn cap(from: Option<Amount>, last: Option<Amount>, to: Option<Amount>) -> Change {
        Change {
            limit: "perSessionCap",
            from,
            to: to.map(format_amount).unwrap_or_default(),
            loosens: to.is_some_and(|to| from.or(last).is_some_and(|before| to > before)),
        }
    }

    /// Without a hard limit nothing stops the agent's month, so taking it away is looser and the first one is tighter.
    pub fn hard_limit(from: Option<Amount>, to: Option<Amount>) -> Change {
        Change {
            limit: "hardLimit",
            from,
            to: to.map_or_else(|| NO_LIMIT.to_owned(), format_amount),
            loosens: from.is_some_and(|from| to.is_none_or(|to| to > from)),
        }
    }
}

/// What the confirmation of these changes is bound to, or nothing when none of them is looser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bound(Vec<(String, String)>);

fn bound(agent_id: &str, changes: &[Change]) -> Option<Bound> {
    if !changes.iter().any(|c| c.loosens) {
        return None;
    }
    let mut fields = vec![("agentId".to_owned(), agent_id.to_owned())];
    for limit in LIMITS {
        let change = changes.iter().find(|c| c.limit == limit);
        let from = change.and_then(|c| c.from).map(format_amount);
        fields.push((format!("{limit}From"), from.unwrap_or_default()));
        fields.push((
            format!("{limit}To"),
            change.map(|c| c.to.clone()).unwrap_or_default(),
        ));
    }
    Some(Bound(fields))
}

pub struct Asked<'a> {
    pub identity: Option<&'a IdentityClient>,
    pub user_id: &'a str,
    pub session_id: &'a str,
    pub approval_id: Option<&'a str>,
    pub skip: bool,
}

impl Asked<'_> {
    /// Spends the confirmation when a change is looser. Call it before the row is locked, and [`still`] once it is.
    pub fn confirm(&self, agent_id: &str, changes: &[Change]) -> Result<Option<Bound>, OwnRefusal> {
        let Some(bound) = bound(agent_id, changes) else {
            return Ok(None);
        };
        self.spend(&bound)?;
        Ok(Some(bound))
    }

    fn spend(&self, bound: &Bound) -> Result<(), OwnRefusal> {
        let approval_id = js_trim(self.approval_id.unwrap_or(""));
        if self.skip && approval_id.is_empty() {
            return Ok(());
        }
        if approval_id.is_empty() || approval_id.len() > APPROVAL_ID_MAX {
            return Err(OwnRefusal::new(REQUIRED));
        }
        let Some(identity) = self.identity else {
            return Err(OwnRefusal::new(UNAVAILABLE));
        };
        let mut fields = bound.0.clone();
        fields.push(("actor".to_owned(), self.user_id.to_owned()));
        // Without a request id identity refuses the same confirmation a second time, whoever sends it.
        let input = ConsumeInput {
            approval_id,
            operation_id: approval_id,
            payload_hash: &customer_payload_hash(SCOPE, &fields),
            target_service: "svc-agents",
            target_id: SCOPE,
            expected_version: "1",
            replay: None,
        };
        let who = PrincipalBinding {
            user_id: self.user_id,
            session_id: self.session_id,
        };
        let (consumed, facts) = identity
            .consume_for(&input, Some(who))
            .map_err(|e| match &e {
                ConsumeError::Refused(message) if identity_code(message).is_some() => {
                    OwnRefusal::new(REQUIRED)
                }
                _ => OwnRefusal::new(UNAVAILABLE),
            })?;
        if facts.kind.as_deref() != Some("same_person")
            || consumed.action_type != SCOPE
            || consumed.requester_id != self.user_id
            || consumed.approver_id.as_deref() != Some(self.user_id)
        {
            return Err(OwnRefusal::new(REQUIRED));
        }
        Ok(())
    }
}

/// The same change judged again under the lock: looser than what stands now needs the confirmation of exactly that.
pub fn still(
    confirmed: Option<&Bound>,
    agent_id: &str,
    changes: &[Change],
) -> Result<(), OwnRefusal> {
    match bound(agent_id, changes) {
        Some(now) if confirmed != Some(&now) => Err(OwnRefusal::new(REQUIRED)),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

    use service_kit::money::parse_amount;

    use super::*;

    #[test]
    fn the_beta_passes_a_looser_limit_without_a_confirmation_and_still_checks_one_that_was_sent() {
        let one = parse_amount("1").unwrap();
        let looser = [Change::raised("perCall", None, one)];
        let code = |skip: bool, approval_id: Option<&str>| {
            Asked {
                identity: None,
                user_id: "11111111-1111-4111-8111-111111111111",
                session_id: "22222222-2222-4222-8222-222222222222",
                approval_id,
                skip,
            }
            .confirm("0a1b2c3d-0000-4000-8000-abcdef012345", &looser)
            .map_err(|refused| refused.code)
            .map(|bound| {
                still(
                    bound.as_ref(),
                    "0a1b2c3d-0000-4000-8000-abcdef012345",
                    &looser,
                )
                .is_ok()
            })
        };
        assert_eq!(code(false, None), Err(REQUIRED.to_owned()));
        assert_eq!(code(true, None), Ok(true));
        assert_eq!(code(true, Some("made-up")), Err(UNAVAILABLE.to_owned()));
    }

    /// `packages/contracts/src/customer-step-up.test.ts` holds the same hash of the same change.
    #[test]
    fn the_app_and_this_service_bind_a_confirmation_to_the_same_payload() {
        let amt = |s: &str| parse_amount(s).unwrap();
        let changes = [
            Change::raised("perCall", Some(amt("0.012")), amt("0.01")),
            Change::raised("perSession", Some(amt("0.5")), amt("0.50")),
            Change::raised("perPeriod", Some(amt("5")), amt("7.5")),
        ];
        let mut fields = bound("0a1b2c3d-0000-4000-8000-abcdef012345", &changes)
            .unwrap()
            .0;
        fields.push((
            "actor".to_owned(),
            "11111111-1111-4111-8111-111111111111".to_owned(),
        ));
        assert_eq!(
            customer_payload_hash(SCOPE, &fields),
            "sha256:98d57f09a3e883a6e43bffc2b690893f31c7dd3e9462b087f0688e94e8d4d536"
        );
    }
}
