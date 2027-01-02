use service_kit::approvals::random_uuid;
use service_kit::json::Json;
use service_kit::time::{Instant, js_date};
use service_kit::tokens::is_guid;

use super::ports::Bus;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferPosted {
    pub transfer_id: String,
    pub sender_user_id: String,
    pub recipient_user_id: String,
    pub amount: String,
    pub asset_id: String,
    pub ledger_tx_id: Option<String>,
    pub partner_move_id: Option<String>,
    pub posted_at: String,
}

/// A larger bill was set up for somebody this person never paid before.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BillToNewPayee {
    pub bill_id: String,
    pub user_id: String,
    pub name: String,
    pub amount: String,
    pub asset_id: String,
    pub leaves_at: String,
    /// Sent on to somebody else later, the same bill is set up anew and told of again.
    pub set_up_at: String,
}

/// A code with the name of somebody's shop pays another number.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OtherShopNumber {
    pub user_id: String,
    pub name: String,
    pub number: String,
    pub yours: String,
}

/// Somebody at a till asks for money of one sale to go back. `user_id`: who can answer, the shop's owner or a manager (`manages`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefundAsked {
    pub ask_id: String,
    pub user_id: String,
    pub sale_id: String,
    pub cashier: String,
    /// In the shop's own money, as it is read: "Rp 405,000".
    pub amount: String,
    /// The shop in dollars, which has pages of its own.
    pub dollars: bool,
    pub manages: bool,
}

/// The time to pay a bill ran out before the bank took it, and the bank has confirmed that nothing left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BillExpired {
    /// One month of a repeating bill has its own.
    pub bill_id: String,
    pub user_id: String,
    /// False: it was asked to go at once.
    pub scheduled: bool,
    pub due_at: String,
    pub expired_at: String,
}

pub(crate) fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

pub(crate) fn amount_ok(s: &str) -> bool {
    let (int, frac) = s.split_once('.').map_or((s, None), |(i, f)| (i, Some(f)));
    !int.is_empty()
        && int.bytes().all(|b| b.is_ascii_digit())
        && frac.is_none_or(|f| (1..=18).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) fn asset_ok(s: &str) -> bool {
    (1..=16).contains(&units(s))
}

fn between(s: &str, max: usize) -> bool {
    (1..=max).contains(&units(s))
}

fn opt(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |v| Json::str(v.clone()))
}

pub struct Notices<'a> {
    pub bus: &'a dyn Bus,
    pub producer: &'a str,
    pub now: Instant,
}

impl Notices<'_> {
    pub(crate) fn publish(
        &self,
        event: &str,
        subject: &str,
        key: &str,
        payload: Json,
        valid: bool,
    ) -> Result<(), String> {
        if !valid {
            return Err(format!("{event} payload from {} is invalid", self.producer));
        }
        let envelope = Json::obj([
            ("id", Json::str(random_uuid()?)),
            ("subject", Json::str(subject)),
            ("version", Json::int(1)),
            ("occurredAt", Json::str(self.now.iso())),
            ("producer", Json::str(self.producer)),
            ("idempotencyKey", Json::str(key)),
            ("payload", payload),
        ]);
        self.bus.publish(subject, key, &envelope)
    }

    pub fn bill_to_new_payee(&self, n: &BillToNewPayee) -> Result<(), String> {
        let valid = is_guid(&n.bill_id)
            && is_guid(&n.user_id)
            && between(&n.name, 128)
            && amount_ok(&n.amount)
            && asset_ok(&n.asset_id)
            && js_date(&n.leaves_at).is_some()
            && js_date(&n.set_up_at).is_some();
        self.publish(
            "billToNewPayee",
            "intafaced.bank.new_payee_bill.created",
            &format!("bank.bill_new_payee:{}:{}", n.bill_id, n.set_up_at),
            Json::obj([
                ("billId", Json::str(n.bill_id.clone())),
                ("userId", Json::str(n.user_id.clone())),
                ("name", Json::str(n.name.clone())),
                ("amount", Json::str(n.amount.clone())),
                ("assetId", Json::str(n.asset_id.clone())),
                ("leavesAt", Json::str(n.leaves_at.clone())),
                ("setUpAt", Json::str(n.set_up_at.clone())),
            ]),
            valid,
        )
    }

    /// Once for each number, however often its code is scanned.
    pub fn other_shop_number(&self, n: &OtherShopNumber) -> Result<(), String> {
        let valid = is_guid(&n.user_id)
            && between(&n.name, 128)
            && between(&n.number, 32)
            && between(&n.yours, 32);
        self.publish(
            "otherShopNumber",
            "intafaced.bank.shop_number.disputed",
            &format!("bank.shop_number:{}:{}", n.user_id, n.number),
            Json::obj([
                ("userId", Json::str(n.user_id.clone())),
                ("name", Json::str(n.name.clone())),
                ("number", Json::str(n.number.clone())),
                ("yours", Json::str(n.yours.clone())),
            ]),
            valid,
        )
    }

    /// Once for each ask and whoever can answer it, however often it is pressed.
    pub fn refund_asked(&self, n: &RefundAsked) -> Result<(), String> {
        let valid = is_guid(&n.ask_id)
            && is_guid(&n.user_id)
            && is_guid(&n.sale_id)
            && between(&n.cashier, 128)
            && between(&n.amount, 32);
        self.publish(
            "shopRefundAsked",
            "intafaced.bank.shop_refund.requested",
            &if n.manages {
                format!("bank.shop_refund_asked:{}:{}", n.ask_id, n.user_id)
            } else {
                format!("bank.shop_refund_asked:{}", n.ask_id)
            },
            Json::obj([
                ("askId", Json::str(n.ask_id.clone())),
                ("userId", Json::str(n.user_id.clone())),
                ("saleId", Json::str(n.sale_id.clone())),
                ("cashier", Json::str(n.cashier.clone())),
                ("amount", Json::str(n.amount.clone())),
                ("dollars", Json::Bool(n.dollars)),
            ]),
            valid,
        )
    }

    /// No name and no amount: a phone shows this on a locked screen.
    pub fn bill_expired(&self, n: &BillExpired) -> Result<(), String> {
        let valid = is_guid(&n.bill_id)
            && is_guid(&n.user_id)
            && js_date(&n.due_at).is_some()
            && js_date(&n.expired_at).is_some();
        self.publish(
            "billExpired",
            "intafaced.bank.bill.expired",
            &format!("bank.bill_expired:{}", n.bill_id),
            Json::obj([
                ("billId", Json::str(n.bill_id.clone())),
                ("userId", Json::str(n.user_id.clone())),
                ("scheduled", Json::Bool(n.scheduled)),
                ("dueAt", Json::str(n.due_at.clone())),
                ("expiredAt", Json::str(n.expired_at.clone())),
            ]),
            valid,
        )
    }

    pub fn transfer_posted(&self, n: &TransferPosted) -> Result<(), String> {
        let valid = between(&n.transfer_id, 128)
            && is_guid(&n.sender_user_id)
            && is_guid(&n.recipient_user_id)
            && amount_ok(&n.amount)
            && asset_ok(&n.asset_id)
            && n.ledger_tx_id.as_deref().is_none_or(|t| between(t, 128))
            && n.partner_move_id.as_deref().is_none_or(|t| between(t, 128))
            && js_date(&n.posted_at).is_some();
        self.publish(
            "personalTransferPosted",
            "intafaced.bank.personal_transfer.posted",
            &format!("pay.transfer_posted:{}", n.transfer_id),
            Json::obj([
                ("transferId", Json::str(n.transfer_id.clone())),
                ("senderUserId", Json::str(n.sender_user_id.clone())),
                ("recipientUserId", Json::str(n.recipient_user_id.clone())),
                ("amount", Json::str(n.amount.clone())),
                ("assetId", Json::str(n.asset_id.clone())),
                ("ledgerTxId", opt(n.ledger_tx_id.as_ref())),
                ("partnerMoveId", opt(n.partner_move_id.as_ref())),
                ("postedAt", Json::str(n.posted_at.clone())),
            ]),
            valid,
        )
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]

    #[derive(Default)]
    struct MemoryBus {
        sent: Mutex<Vec<(String, String, Json)>>,
    }

    impl crate::transfers::ports::Bus for MemoryBus {
        fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
            let mut sent = self.sent.lock().map_err(|e| e.to_string())?;
            if !sent.iter().any(|(_, id, _)| id == msg_id) {
                sent.push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
            }
            Ok(())
        }
    }
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_posted_send_goes_out_once_under_its_business_key() {
        let bus = MemoryBus::default();
        let n = Notices {
            bus: &bus,
            producer: "svc-bank",
            now: js_date("2026-01-01T00:00:00.000Z").unwrap(),
        };
        let posted = TransferPosted {
            transfer_id: "t-00000001".to_owned(),
            sender_user_id: "11111111-1111-4111-8111-111111111111".to_owned(),
            recipient_user_id: "22222222-2222-4222-8222-222222222222".to_owned(),
            amount: "10".to_owned(),
            asset_id: "USDC".to_owned(),
            ledger_tx_id: Some("tx-1".to_owned()),
            partner_move_id: None,
            posted_at: "2026-01-01T00:00:00.000Z".to_owned(),
        };
        n.transfer_posted(&posted).unwrap();
        n.transfer_posted(&posted).unwrap();
        let sent = bus.sent.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].1, "pay.transfer_posted:t-00000001");
        assert_eq!(sent[0].0, "intafaced.bank.personal_transfer.posted");
        let bad = TransferPosted {
            amount: "-1".to_owned(),
            ..posted
        };
        assert!(n.transfer_posted(&bad).is_err());
    }
}
