use service_kit::json::Json;
use service_kit::money::Amount;
use service_kit::time::Instant;

use crate::access::ACTION_APPROVAL_UNWIRED;
use crate::errors::{AcademyError, Refusal};

pub trait Stake: Send + Sync {
    fn stake_of(&self, user_id: &str) -> Result<Amount, Refusal>;
}

pub struct FixedStake(pub Amount);

impl Stake for FixedStake {
    fn stake_of(&self, _user_id: &str) -> Result<Amount, Refusal> {
        Ok(self.0)
    }
}

pub trait HostRights: Send + Sync {
    fn perks_of(&self, user_id: &str) -> Result<Json, Refusal>;
}

pub struct BaseHostRights;

pub fn base_perks() -> Json {
    Json::obj([
        ("feeDiscountBps", Json::int(0)),
        ("p2pLimitMultiplier", Json::int(1)),
        ("copyFollowerCap", Json::int(0)),
        ("lobbyHostRights", Json::Bool(false)),
        ("cardTier", Json::str("none")),
        ("otcAccess", Json::Bool(false)),
        ("launchpadTier", Json::int(0)),
    ])
}

impl HostRights for BaseHostRights {
    fn perks_of(&self, _user_id: &str) -> Result<Json, Refusal> {
        Ok(base_perks())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamCredential {
    pub url: String,
    pub token: String,
    pub expires_at: Instant,
}

pub trait Stream: Send + Sync {
    fn id(&self) -> &str;
    fn usable(&self) -> bool;
    fn constructed(&self) -> bool;
    fn probed(&self) -> bool;
    fn open_room(&self, session_id: &str) -> Result<String, Refusal>;
    fn credential(
        &self,
        session_id: &str,
        stream_room: &str,
        user_id: &str,
        role: &str,
    ) -> Result<StreamCredential, Refusal>;
    fn close_room(&self, stream_room: &str) -> Result<(), Refusal>;
}

pub struct NullStream;

fn stream_unavailable(message: &str) -> Refusal {
    Refusal::Academy(AcademyError::new(message, "academy.stream_unavailable"))
}

impl Stream for NullStream {
    fn id(&self) -> &str {
        "null"
    }
    fn usable(&self) -> bool {
        false
    }
    fn constructed(&self) -> bool {
        false
    }
    fn probed(&self) -> bool {
        false
    }
    fn open_room(&self, _session_id: &str) -> Result<String, Refusal> {
        Err(stream_unavailable(
            "No streaming provider is configured — set ACADEMY_STREAM_PROVIDER and its URL (SOCKET §13 socket.stream-provider)",
        ))
    }
    fn credential(&self, _: &str, _: &str, _: &str, _: &str) -> Result<StreamCredential, Refusal> {
        Err(stream_unavailable(
            "No streaming provider is configured — this lobby can run as text and presence only (SOCKET §13 socket.stream-provider)",
        ))
    }
    fn close_room(&self, _stream_room: &str) -> Result<(), Refusal> {
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalConsume {
    pub approval_id: String,
    pub operation_id: String,
    pub payload_hash: String,
    pub target_service: &'static str,
    pub target_id: String,
    pub expected_version: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConsumedApproval {
    pub requester_id: String,
    pub approver_id: Option<String>,
}

pub trait Approvals: Send + Sync {
    fn consume(&self, input: &ApprovalConsume) -> Result<ConsumedApproval, Refusal>;
}

pub struct UnwiredApprovals;

impl Approvals for UnwiredApprovals {
    fn consume(&self, _input: &ApprovalConsume) -> Result<ConsumedApproval, Refusal> {
        Err(Refusal::Approval {
            message: "IDENTITY_URL is unpublished; academy operator mutate does not invent a second person".to_owned(),
            code: ACTION_APPROVAL_UNWIRED.to_owned(),
        })
    }
}

pub struct StubApprovals(pub String);

impl Approvals for StubApprovals {
    fn consume(&self, _input: &ApprovalConsume) -> Result<ConsumedApproval, Refusal> {
        Ok(ConsumedApproval {
            requester_id: "requester".to_owned(),
            approver_id: Some(self.0.clone()),
        })
    }
}

pub trait LinkedWallets: Send + Sync {
    fn read(&self, user_id: &str) -> Option<Json>;
    fn wired(&self) -> bool {
        true
    }
}

pub struct NoLinkedWallets;

impl LinkedWallets for NoLinkedWallets {
    fn wired(&self) -> bool {
        false
    }
    fn read(&self, _user_id: &str) -> Option<Json> {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaperFlag {
    pub market_id: String,
    pub symbol: String,
    pub paper: bool,
}

pub trait PaperFlags: Send + Sync {
    fn lookup(&self, market_id: &str, symbol: &str) -> Result<Option<PaperFlag>, Refusal>;
    fn wired(&self) -> bool {
        true
    }
}

pub struct NoPaperFlags;

impl PaperFlags for NoPaperFlags {
    fn wired(&self) -> bool {
        false
    }
    fn lookup(&self, _market_id: &str, _symbol: &str) -> Result<Option<PaperFlag>, Refusal> {
        Err(Refusal::Academy(AcademyError::new(
            "the paper flag cannot be read: TRADE_URL is unset",
            "academy.paper_flag_unavailable",
        )))
    }
}

pub trait Ledger: Send + Sync {
    fn post_recipe(
        &self,
        recipe: &str,
        idempotency_key: &str,
        input: &Json,
    ) -> Result<Json, Refusal>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferFact {
    pub tx_hash: String,
    pub block_number: u64,
    pub from: String,
    pub to: String,
    pub amount: u128,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TxFact {
    Unseen,
    Reverted {
        block_number: u64,
    },
    Mined {
        block_number: u64,
        confirmations: u64,
        transfers: Vec<TransferFact>,
    },
}

pub trait Chain: Send + Sync {
    fn block_number(&self) -> Result<u64, Refusal>;
    fn transaction(&self, tx_hash: &str, token: &str) -> Result<TxFact, Refusal>;
    fn transfers(
        &self,
        token: &str,
        from: &str,
        to: &str,
        from_block: u64,
    ) -> Result<Vec<TransferFact>, Refusal>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefundSend {
    pub key: String,
    pub chain_id: u64,
    pub token: String,
    pub to: String,
    pub amount: u128,
}

pub trait Refunds: Send + Sync {
    fn send(&self, input: &RefundSend) -> Result<Option<String>, Refusal>;
}

pub trait Bus: Send + Sync {
    fn id(&self) -> &str;
    fn usable(&self) -> bool;
    fn publish(&self, subject: &str, msg_id: &str, payload: &Json) -> Result<(), String>;
}

pub struct NoBus;

impl Bus for NoBus {
    fn id(&self) -> &str {
        "none"
    }
    fn usable(&self) -> bool {
        false
    }
    fn publish(&self, _subject: &str, _msg_id: &str, _payload: &Json) -> Result<(), String> {
        Err("no event bus: NATS was not reached at start-up".to_owned())
    }
}

pub struct JetStreamBus(pub service_kit::nats::JetStream);

impl JetStreamBus {
    pub fn connect(url: &str, producer: &str, prefix: &str) -> Result<JetStreamBus, String> {
        let js =
            service_kit::nats::JetStream::connect(url, producer, std::time::Duration::from_secs(5))
                .map_err(|e| e.0)?;
        js.ensure_stream(&service_kit::nats::stream_config("academy", prefix))
            .map_err(|e| e.0)?;
        Ok(JetStreamBus(js))
    }
}

impl Bus for JetStreamBus {
    fn id(&self) -> &str {
        "bus"
    }
    fn usable(&self) -> bool {
        true
    }
    fn publish(&self, subject: &str, msg_id: &str, payload: &Json) -> Result<(), String> {
        self.0
            .publish(subject, msg_id, payload.compact().as_bytes())
            .map(|_| ())
            .map_err(|e| e.0)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaymentSettings {
    pub chain_id: i64,
    pub token: String,
    pub decimals: i64,
    pub asset: String,
    pub receiver: String,
    pub confirmations: i64,
}

pub struct Ports {
    pub stake: Box<dyn Stake>,
    pub host_rights: Box<dyn HostRights>,
    pub stream: Box<dyn Stream>,
    pub stream_configured: Option<String>,
    pub approvals: Box<dyn Approvals>,
    pub wallets: Box<dyn LinkedWallets>,
    pub paper_flags: Box<dyn PaperFlags>,
    pub payment_settings: Option<PaymentSettings>,
    pub ledger: Option<Box<dyn Ledger>>,
    pub chain: Option<Box<dyn Chain>>,
    pub refunds: Option<Box<dyn Refunds>>,
    pub object_bytes: Box<dyn crate::assessment::storage::ObjectBytes>,
    pub bus: Box<dyn Bus>,
    pub services: crate::curriculum::internal::ServiceAuth,
}

impl Ports {
    pub fn unwired() -> Ports {
        Ports {
            stake: Box::new(FixedStake(Amount::ZERO)),
            host_rights: Box::new(BaseHostRights),
            stream: Box::new(NullStream),
            stream_configured: None,
            approvals: Box::new(UnwiredApprovals),
            wallets: Box::new(NoLinkedWallets),
            paper_flags: Box::new(NoPaperFlags),
            payment_settings: None,
            ledger: None,
            chain: None,
            refunds: None,
            object_bytes: Box::new(crate::assessment::storage::HttpObjectBytes::default()),
            bus: Box::new(NoBus),
            services: crate::curriculum::internal::ServiceAuth::unwired(),
        }
    }

    pub fn ready(&self) -> Json {
        let mut stream = vec![
            ("id".to_owned(), Json::str(self.stream.id())),
            ("usable".to_owned(), Json::Bool(self.stream.usable())),
            (
                "constructed".to_owned(),
                Json::Bool(self.stream.constructed()),
            ),
        ];
        if let Some(c) = &self.stream_configured {
            stream.push(("configured".to_owned(), Json::str(c.clone())));
        }
        stream.push(("probed".to_owned(), Json::Bool(self.stream.probed())));
        Json::obj([
            ("ready", Json::Bool(true)),
            ("stream", Json::Object(stream)),
            (
                "xp",
                Json::obj([
                    ("id", Json::str(self.bus.id())),
                    ("usable", Json::Bool(self.bus.usable())),
                    ("publishes", Json::str("intafaced.identity.xp.earned")),
                ]),
            ),
            (
                "payments",
                Json::obj([
                    (
                        "sells",
                        Json::Bool(
                            self.payment_settings.is_some()
                                && self.chain.is_some()
                                && self.ledger.is_some(),
                        ),
                    ),
                    ("refunds", Json::Bool(self.refunds.is_some())),
                ]),
            ),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unwired_stack_reports_nothing_usable() {
        assert_eq!(
            Ports::unwired().ready().compact(),
            r#"{"ready":true,"stream":{"id":"null","usable":false,"constructed":false,"probed":false},"xp":{"id":"none","usable":false,"publishes":"intafaced.identity.xp.earned"},"payments":{"sells":false,"refunds":false}}"#
        );
    }
}
