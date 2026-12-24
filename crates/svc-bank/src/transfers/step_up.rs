use postgres::GenericClient;
pub use service_kit::approvals::customer_payload_hash as payload_hash;
use service_kit::approvals::{ConsumeError, ConsumeInput, PrincipalBinding, identity_code};
use service_kit::edge::Principal;
use service_kit::schema::js_trim;
use service_kit::time::{Instant, zod_datetime};

use super::{Approvals, Deps, Settings};
use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{at, pg, with};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Binding {
    pub action_type: &'static str,
    pub fields: Vec<(String, String)>,
    pub operation_key: String,
}

fn fields(pairs: &[(&str, Option<&str>)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .filter_map(|(k, v)| v.map(|v| ((*k).to_owned(), v.to_owned())))
        .collect()
}

fn some(v: Option<&str>) -> Option<&str> {
    v.filter(|s| !s.is_empty())
}

pub struct ToUser<'a> {
    pub actor: &'a str,
    pub transfer_id: &'a str,
    pub from_space_id: &'a str,
    pub to_user_id: &'a str,
    pub asset_id: &'a str,
    pub amount: &'a str,
    pub note: Option<&'a str>,
    pub reference: Option<&'a str>,
    pub request_id: Option<&'a str>,
}

pub fn to_user_binding(i: &ToUser<'_>) -> Binding {
    Binding {
        action_type: "bank.step_up.transfers.toUser",
        operation_key: i.transfer_id.to_owned(),
        fields: fields(&[
            ("actor", Some(i.actor)),
            ("transferId", Some(i.transfer_id)),
            ("fromSpaceId", Some(i.from_space_id)),
            ("toUserId", Some(i.to_user_id)),
            ("assetId", Some(i.asset_id)),
            ("amount", Some(i.amount)),
            ("note", some(i.note)),
            ("reference", some(i.reference)),
            ("requestId", some(i.request_id)),
        ]),
    }
}

pub struct CreateTransfer<'a> {
    pub actor: &'a str,
    pub transfer_id: &'a str,
    pub from_space_id: &'a str,
    pub to_space_id: &'a str,
    pub asset_id: &'a str,
    pub amount: &'a str,
    pub note: Option<&'a str>,
    pub reference: Option<&'a str>,
}

pub fn create_transfer_binding(i: &CreateTransfer<'_>) -> Binding {
    Binding {
        action_type: "bank.step_up.transfers.create",
        operation_key: i.transfer_id.to_owned(),
        fields: fields(&[
            ("actor", Some(i.actor)),
            ("transferId", Some(i.transfer_id)),
            ("fromSpaceId", Some(i.from_space_id)),
            ("toSpaceId", Some(i.to_space_id)),
            ("assetId", Some(i.asset_id)),
            ("amount", Some(i.amount)),
            ("note", some(i.note)),
            ("reference", some(i.reference)),
        ]),
    }
}

pub struct Schedule<'a> {
    pub actor: &'a str,
    pub schedule_id: &'a str,
    pub from_space_id: &'a str,
    pub asset_id: &'a str,
    pub amount: &'a str,
    pub cadence: &'a str,
    pub starts_at: &'a str,
    pub ends_at: Option<&'a str>,
}

fn schedule_fields(i: &Schedule<'_>, payee: (&str, &str)) -> Vec<(String, String)> {
    fields(&[
        ("actor", Some(i.actor)),
        ("scheduleId", Some(i.schedule_id)),
        ("fromSpaceId", Some(i.from_space_id)),
        (payee.0, Some(payee.1)),
        ("assetId", Some(i.asset_id)),
        ("amount", Some(i.amount)),
        ("cadence", Some(i.cadence)),
        ("startsAt", Some(i.starts_at)),
        ("endsAt", Some(i.ends_at.unwrap_or(""))),
    ])
}

pub fn schedule_binding(i: &Schedule<'_>, to_space_id: &str) -> Binding {
    Binding {
        action_type: "bank.step_up.transfers.schedule",
        operation_key: i.schedule_id.to_owned(),
        fields: schedule_fields(i, ("toSpaceId", to_space_id)),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepUpUse {
    pub approval_id: String,
    pub user_id: String,
    pub session_id: String,
    pub action_type: String,
    pub payload_hash: String,
    pub operation_key: String,
    pub expires_at: Instant,
}

pub trait UseStore {
    fn get(&self, approval_id: &str) -> Result<Option<StepUpUse>, Refusal>;
    fn record(&self, use_: &StepUpUse) -> Result<StepUpUse, Refusal>;
}

pub struct SqlUses<'a>(pub &'a Store);

const USE_COLS: &str = "approval_id, user_id, session_id, action_type, payload_hash, operation_key, \
     floor(extract(epoch from expires_at) * 1000)::int8";

fn use_of(r: &postgres::Row) -> Result<StepUpUse, Refusal> {
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    Ok(StepUpUse {
        approval_id: s(0)?,
        user_id: s(1)?,
        session_id: s(2)?,
        action_type: s(3)?,
        payload_hash: s(4)?,
        operation_key: s(5)?,
        expires_at: Instant(r.try_get::<_, i64>(6).map_err(|e| pg(&e))?),
    })
}

fn get_use(c: &mut impl GenericClient, approval_id: &str) -> Result<Option<StepUpUse>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {USE_COLS} FROM bank.step_up_uses WHERE approval_id = $1 LIMIT 1"),
            &[&approval_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(use_of).transpose()
}

impl UseStore for SqlUses<'_> {
    fn get(&self, approval_id: &str) -> Result<Option<StepUpUse>, Refusal> {
        with(self.0, |c| get_use(c, approval_id))
    }
    fn record(&self, u: &StepUpUse) -> Result<StepUpUse, Refusal> {
        with(self.0, |c| {
            let rows = c
                .query(
                    &format!(
                        "INSERT INTO bank.step_up_uses \
                         (approval_id, user_id, session_id, action_type, payload_hash, operation_key, expires_at) \
                         VALUES ($1, $2, $3, $4, $5, $6, {}) ON CONFLICT (approval_id) DO NOTHING \
                         RETURNING {USE_COLS}",
                        at("$7")
                    ),
                    &[
                        &u.approval_id,
                        &u.user_id,
                        &u.session_id,
                        &u.action_type,
                        &u.payload_hash,
                        &u.operation_key,
                        &u.expires_at.0,
                    ],
                )
                .map_err(|e| pg(&e))?;
            if let Some(r) = rows.first() {
                return use_of(r);
            }
            get_use(c, &u.approval_id)?
                .ok_or_else(|| Refusal::Other("step_up_uses: conflict without a row".to_owned()))
        })
    }
}

pub struct Request<'a> {
    pub user_id: &'a str,
    pub session_id: &'a str,
    pub binding: &'a Binding,
    pub approval_id: Option<&'a str>,
    pub replay: bool,
}

const FRESH: &str = "A fresh confirmation is required. Confirm again.";
const USED: &str = "This approval was already used. Confirm again.";
const MISMATCH: &str = "The approval was for different details. Confirm again.";

fn consume_failure(err: &ConsumeError) -> Refusal {
    if let ConsumeError::Refused(message) = err {
        match identity_code(message) {
            Some("action_approval.consumed") => return refuse("bank.step_up_used", USED),
            Some("action_approval.payload_mismatch" | "action_approval.target_mismatch") => {
                return refuse("bank.step_up_mismatch", MISMATCH);
            }
            Some(
                "action_approval.expired"
                | "action_approval.not_found"
                | "action_approval.not_approved"
                | "action_approval.not_pending"
                | "action_approval.already_terminal"
                | "action_approval.not_requester"
                | "action_approval.service_mismatch",
            ) => return refuse("bank.step_up_required", FRESH),
            _ => {}
        }
    }
    refuse(
        "bank.step_up_unavailable",
        "Confirmation could not be checked right now. Nothing was sent. Try again shortly.",
    )
}

pub struct Gate<'a> {
    pub required: bool,
    pub approvals: &'a dyn Approvals,
    pub store: &'a dyn UseStore,
    pub now: Instant,
}

impl Gate<'_> {
    pub fn require(&self, req: &Request<'_>) -> Result<(), Refusal> {
        if !self.required {
            return Ok(());
        }
        let approval_id = js_trim(req.approval_id.unwrap_or(""));
        if approval_id.is_empty() {
            return Err(refuse(
                "bank.step_up_required",
                "This needs a fresh confirmation (passkey or authenticator code).",
            ));
        }
        let b = req.binding;
        let hash = payload_hash(b.action_type, &b.fields);
        if let Some(earlier) = self.store.get(approval_id)? {
            if earlier.user_id != req.user_id
                || earlier.session_id != req.session_id
                || earlier.action_type != b.action_type
            {
                return Err(refuse("bank.step_up_required", FRESH));
            }
            if earlier.payload_hash != hash {
                return Err(refuse("bank.step_up_mismatch", MISMATCH));
            }
            if req.replay
                && earlier.operation_key == b.operation_key
                && self.now.0 < earlier.expires_at.0
            {
                return Ok(());
            }
            return Err(refuse("bank.step_up_used", USED));
        }
        let input = ConsumeInput {
            approval_id,
            operation_id: approval_id,
            payload_hash: &hash,
            target_service: "svc-bank",
            target_id: b.action_type,
            expected_version: "1",
            replay: None,
        };
        let who = PrincipalBinding {
            user_id: req.user_id,
            session_id: req.session_id,
        };
        let (consumed, facts) = self
            .approvals
            .consume(&input, Some(who))
            .map_err(|e| consume_failure(&e))?;
        if facts.kind.as_deref() != Some("same_person")
            || consumed.requester_id != req.user_id
            || consumed.approver_id.as_deref() != Some(req.user_id)
        {
            return Err(refuse("bank.step_up_required", FRESH));
        }
        let expires_at = zod_datetime(&facts.expires_at, true)
            .ok_or_else(|| Refusal::Other("Invalid time value".to_owned()))?;
        let winner = self.store.record(&StepUpUse {
            approval_id: approval_id.to_owned(),
            user_id: req.user_id.to_owned(),
            session_id: req.session_id.to_owned(),
            action_type: b.action_type.to_owned(),
            payload_hash: hash.clone(),
            operation_key: b.operation_key.clone(),
            expires_at,
        })?;
        if winner.session_id != req.session_id
            || winner.operation_key != b.operation_key
            || winner.payload_hash != hash
        {
            return Err(refuse("bank.step_up_used", USED));
        }
        Ok(())
    }
}

pub fn enforced(d: &Deps<'_>) -> bool {
    d.w.settings.step_up_required
}

/// Whether this caller sends money out without being asked again: only the person's own signed-in session, never an API key or a sub-account.
pub fn not_asked(settings: &Settings, p: &Principal) -> bool {
    settings.skip_confirmation && p.kid.is_none() && p.sub_account.is_none()
}

pub fn require(
    d: &Deps<'_>,
    principal: &Principal,
    binding: &Binding,
    approval_id: Option<&str>,
) -> Result<(), Refusal> {
    require_with(d, principal, binding, approval_id, true)
}

pub fn require_with(
    d: &Deps<'_>,
    principal: &Principal,
    binding: &Binding,
    approval_id: Option<&str>,
    replay: bool,
) -> Result<(), Refusal> {
    Gate {
        required: enforced(d),
        approvals: d.w.approvals.as_ref(),
        store: &SqlUses(d.store),
        now: d.now,
    }
    .require(&Request {
        user_id: &principal.user_id,
        session_id: &principal.sid,
        binding,
        approval_id,
        replay,
    })
}
