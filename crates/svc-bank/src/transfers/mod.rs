pub mod calendar;
pub mod hears;
pub mod moves;
pub mod notices;
pub mod personal;
pub mod ports;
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
    pub step_up_required: bool,
    /// The beta with TEST money: the person's own signed-in session sends money out without a second confirmation.
    /// `service_kit::env::base` stops any other start.
    pub skip_confirmation: bool,
    pub scheduled_transfers: bool,
    pub batch_size: Option<i64>,
    pub producer: String,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            send_review: None,
            step_up_required: false,
            skip_confirmation: false,
            scheduled_transfers: true,
            batch_size: None,
            producer: String::new(),
        }
    }
}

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
    pub handles: Option<Box<dyn PartyHandles>>,
    pub extras: Box<dyn ExtraControls>,
    pub approvals: Box<dyn Approvals>,
    pub bus: Box<dyn Bus>,
    /// None: nobody is asked whether an owner could hear of what waits for them.
    pub hears: Option<Box<dyn ports::OwnerHears>>,
    pub settings: Settings,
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
            hears: None,
            settings: Settings::default(),
        }
    }
}

pub struct Deps<'a> {
    pub store: &'a crate::db::Store,
    pub ledger: &'a dyn crate::spaces::ports::Ledger,
    pub custody: &'a crate::partner::custody::Custody<'a>,
    pub partner: &'a crate::partner::router::Wiring,
    pub w: &'a Wiring,
    pub now: service_kit::time::Instant,
}

/// How long a move whose reply was lost may still land: until then nobody tries it again.
pub const POST_IN_FLIGHT_BOUND_SECONDS: i64 = 7 * 60;

pub const NO_PARTNER_BANK: &str = "bank.no_partner_bank";
const NO_PARTNER_BANK_MESSAGE: &str = "No banking partner holds this money, and INTAFACED holds no customer money, so nothing was moved.";

/// INTAFACED holds no customer money, so whatever no partner bank holds cannot be moved.
pub fn no_partner_bank() -> crate::errors::Refusal {
    crate::partner::refuse(NO_PARTNER_BANK, NO_PARTNER_BANK_MESSAGE)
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
