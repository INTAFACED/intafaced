//! The transfers slice (`PORT.md`): moves between spaces and standing orders (`schedules`), sends to another person and
//! payment requests (`personal`, `requests`), the owner's terms, fees and limit requests (`terms`, `limits`), the send
//! review (`review`), holds on received funds (`holds`), the region notice and the person's extra checks (`safety`), the
//! step-up on money out (`step_up`), when an order's occurrences fall (`calendar`), what the slice asks of svc-identity
//! and the bus (`ports`, `notices`), and the calls (`router`).
//!
//! Money moves only through svc-ledger's recipe door, asked through [`moves::post_customer`] (never
//! `spaces::ports::Ledger::post_recipe` directly), never by entries assembled here, or through the partner bank that
//! holds a person's money (`partner::custody`). Every recipe the slice posts moves a customer balance, so with the
//! custodial layer off (`LEDGER_CUSTODY_LAYER`, AGENTS.md floor 1) each refuses `bank.no_partner_bank` before
//! svc-ledger is asked, as `custodyGuardedLedger` did.

pub mod calendar;
pub mod holds;
pub mod limits;
pub mod moves;
pub mod notices;
pub mod personal;
pub mod ports;
pub mod requests;
pub mod review;
pub mod router;
pub mod safety;
pub mod schedules;
pub mod step_up;
pub mod terms;

use service_kit::approvals::{
    ConsumeError, ConsumeInput, Consumed, Facts, IdentityClient, PrincipalBinding,
};

use ports::{Bus, ExtraControls, NoBus, NoIdentity, PartyHandles, RecipientState, SecurityLock};

#[derive(Debug, Clone)]
pub struct Settings {
    pub send_review: Option<String>,
    pub remind_policy: Option<String>,
    pub stranger_hold_days: Option<i64>,
    pub schedule_edit_cutoff: Option<String>,
    /// `BANK_STEP_UP_MONEY_OUT` is `required`.
    pub step_up_required: bool,
    pub blocked_region_notice: Option<String>,
    pub scheduled_transfers: bool,
    pub batch_size: Option<i64>,
    pub producer: String,
    pub business_invite_minutes: Option<String>,
    pub bill_reader: Option<String>,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            send_review: None,
            remind_policy: None,
            stranger_hold_days: None,
            schedule_edit_cutoff: None,
            step_up_required: false,
            blocked_region_notice: None,
            scheduled_transfers: true,
            batch_size: None,
            producer: String::new(),
            business_invite_minutes: None,
            bill_reader: None,
        }
    }
}

/// `ActionApprovalConsumer`: svc-identity's consume of a person's own approval.
pub trait Approvals: Send + Sync {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError>;
}

impl Approvals for IdentityClient {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        self.consume_for(input, principal)
    }
}

/// `unwiredApprovalConsumer`: no `IDENTITY_URL`, so nothing is approved.
pub struct NoApprovals;

impl Approvals for NoApprovals {
    fn consume(
        &self,
        _input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        Err(ConsumeError::Refused(
            "IDENTITY_URL is unpublished; bank ops do not invent a second person".to_owned(),
        ))
    }
}

pub struct Wiring {
    pub recipients: Box<dyn RecipientState>,
    pub lock: Box<dyn SecurityLock>,
    pub kyc_gates: Option<Box<dyn crate::kyc_gates::KycGates>>,
    /// None without `IDENTITY_URL`: a receipt names no handle and says why.
    pub handles: Option<Box<dyn PartyHandles>>,
    pub extras: Box<dyn ExtraControls>,
    pub approvals: Box<dyn Approvals>,
    pub bus: Box<dyn Bus>,
    pub settings: Settings,
    pub credit_posted: Option<Box<dyn ports::CreditPosted>>,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            recipients: Box::new(NoIdentity),
            lock: Box::new(NoIdentity),
            kyc_gates: None,
            handles: None,
            extras: Box::new(NoIdentity),
            approvals: Box::new(NoApprovals),
            bus: Box::new(NoBus),
            settings: Settings::default(),
            credit_posted: None,
        }
    }
}

pub struct Deps<'a> {
    pub store: &'a crate::db::Store,
    pub ledger: &'a dyn crate::spaces::ports::Ledger,
    pub custody: &'a crate::partner::custody::Custody<'a>,
    pub partner: &'a crate::partner::router::Wiring,
    pub spaces: &'a crate::spaces::Wiring,
    pub w: &'a Wiring,
    pub now: service_kit::time::Instant,
}

/// The refusal of a customer-balance post with the custodial layer off.
pub const NO_PARTNER_BANK: &str = "bank.no_partner_bank";
pub(crate) const NO_PARTNER_BANK_MESSAGE: &str = "No banking partner holds this money, and INTAFACED holds no customer money, so nothing was moved.";

/// `custodyGuardedLedger`: with the custodial layer off no customer balance is posted from here, refused by name.
pub fn custody_guard(d: &Deps<'_>) -> Result<(), crate::errors::Refusal> {
    if d.partner.custody_layer == "on" {
        return Ok(());
    }
    Err(crate::partner::refuse(
        NO_PARTNER_BANK,
        NO_PARTNER_BANK_MESSAGE,
    ))
}

impl Deps<'_> {
    pub fn money(&self) -> crate::spaces::space::Money<'_> {
        crate::spaces::space::Money {
            ledger: self.ledger,
            custody: self.custody,
            now: self.now,
        }
    }

    pub fn notices(&self) -> notices::Notices<'_> {
        notices::Notices {
            bus: self.w.bus.as_ref(),
            producer: &self.w.settings.producer,
            now: self.now,
        }
    }
}
