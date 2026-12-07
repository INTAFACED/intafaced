//! A send out of the partner bank to an outside address (`ramps.partnerSend.quote`, `ramps.partnerSend.start`).
//!
//! At launch INTAFACED holds no customer money (`docs/adr/2026-11-10-launch-money-model.md`): a person's bank money is
//! held by the partner, and a withdrawal of it is one the partner carries out for them. The person names a coin, a
//! network the asset registry opens for it, an outside address and the amount that arrives; the quote gives the
//! partner's own fee on top and what leaves their balance, and moves nothing. The start asks again, refuses if the
//! partner's fee is no longer the one the person read, and hands the partner one send under the request's business key
//! (`bank.partner-send:<user>:<request>`): the amount out to the address, and the partner's fee, in one step. A retry
//! under the same request answers the send already made, and one asking other terms under it is a conflict; the ledger
//! posts nothing.
//!
//! Every check comes before the partner is asked: the money must be at the partner, the security lock and the owner's
//! self-freeze open, the network one the registry lists for the coin, the address an address on it and clear of the
//! fraud and sanctions lists (a blank sanctions list refuses), the address a ready entry of the person's address book
//! (saved for the coin on the network, approved, past its cooling-off: the gate svc-pay's withdrawal passes too), and
//! the amount with its fee within what the partner lets go now (its purchase holds left out). A partner that does not
//! say its fee is "not known", and nothing is sent.

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::trpc::TrpcError;

use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::partner::{
    AccountRef, Move, SendOutRequest, SentTo, balance_not_known, move_conflict, refuse,
};
use crate::spaces::space::with;
use crate::transfers::ports::assert_holds_open;

use super::book::customer::{Book, sendable_state, withdraw_networks};
use super::book::fraud;
use super::refs::{is_evm_address_ref, js_trim};
use super::{Deps, sanctions};

/// What the person asks: the coin, the network, the outside address and the amount that arrives.
pub struct Ask<'a> {
    pub user_id: &'a str,
    pub asset_id: &'a str,
    pub network_id: &'a str,
    pub address: &'a str,
    pub amount: &'a str,
}

/// The partner's terms for one send, read before anything moves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Quote {
    pub asset_id: String,
    pub network_id: String,
    pub network_label: String,
    pub address: String,
    pub amount: Amount,
    /// The partner's fee on top, or `None` while it does not say it.
    pub fee: Option<Amount>,
    /// What the partner lets go of the person's balance now.
    pub withdrawable: Amount,
    pub held_at: &'static str,
}

impl Quote {
    pub fn json(&self) -> Json {
        let total = self.fee.and_then(|f| self.amount.checked_add(f));
        Json::obj([
            ("assetId", Json::str(&self.asset_id)),
            ("networkId", Json::str(&self.network_id)),
            ("networkLabel", Json::str(&self.network_label)),
            ("address", Json::str(&self.address)),
            ("amount", Json::str(format_amount(self.amount))),
            (
                "fee",
                self.fee.map_or(Json::Null, |f| Json::str(format_amount(f))),
            ),
            (
                "total",
                total.map_or(Json::Null, |t| Json::str(format_amount(t))),
            ),
            ("arrives", Json::str(format_amount(self.amount))),
            ("withdrawable", Json::str(format_amount(self.withdrawable))),
            ("heldAt", Json::str(self.held_at)),
        ])
    }
}

fn not_held() -> Refusal {
    refuse(
        "bank.no_partner_bank",
        "No banking partner holds this money, and INTAFACED holds no customer money, so nothing was moved.",
    )
}

/// The number of places a decimal text gives after its point.
fn places(text: &str) -> usize {
    text.split_once('.').map_or(0, |(_, f)| f.len())
}

/// `quote`: every check, then the partner's fee. Moves nothing.
pub fn quote(d: &Deps<'_>, ask: &Ask<'_>) -> Result<Quote, Refusal> {
    let custody = d.partner.custody(d.store);
    let Some(bank) = custody.bank_for(ask.user_id) else {
        return Err(not_held());
    };
    let asset = js_trim(ask.asset_id).to_uppercase();
    let network = js_trim(ask.network_id).to_lowercase();
    let address = js_trim(ask.address).to_owned();
    let text = js_trim(ask.amount);
    let assets = withdraw_networks(d.ledger)?;
    let Some(listed) = assets.iter().find(|a| a.asset_id == asset) else {
        return Err(refuse(
            "bank.withdraw_network_unsupported",
            format!("{asset} cannot be withdrawn right now. Nothing was sent"),
        ));
    };
    let Some((_, label)) = listed.networks.iter().find(|(id, _)| *id == network) else {
        let labels: Vec<&str> = listed.networks.iter().map(|(_, l)| l.as_str()).collect();
        return Err(refuse(
            "bank.withdraw_network_unsupported",
            format!(
                "{asset} is not sent on {network}. Choose one of: {}. Nothing was sent",
                labels.join(", ")
            ),
        ));
    };
    if !is_evm_address_ref(&address) {
        return Err(refuse(
            "bank.partner_send_address_invalid",
            format!("This is not an address on {label}. Nothing was sent"),
        ));
    }
    let amount = parse_amount(text).map_err(|_| {
        refuse(
            "bank.ramp_invalid_amount",
            "Enter the amount as a number, like 25 or 25.5",
        )
    })?;
    if !amount.is_positive() {
        return Err(refuse(
            "bank.ramp_invalid_amount",
            "The amount to withdraw must be above zero",
        ));
    }
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the registry holds precision to a small whole number"
    )]
    let precision = listed.precision.max(0.0) as usize;
    if places(text) > precision {
        return Err(refuse(
            "bank.ramp_invalid_amount",
            format!("{asset} takes up to {precision} places after the point"),
        ));
    }
    if with(d.store, |c| fraud::is_listed(c, Some(&network), &address))? {
        return Err(fraud::refuse_listed());
    }
    sanctions::assert_clear(
        d.w.settings.destination_sanctions.as_deref(),
        Some(&network),
        &address,
    )?;
    address_ready(d, ask.user_id, &asset, &network, label, &address)?;
    let account = AccountRef::main(ask.user_id, &asset);
    let seen = bank.balance(&account, d.now);
    if seen.amount.is_none() || seen.as_of.is_none() {
        return Err(balance_not_known(seen.label));
    }
    let withdrawable = bank.free_now(&account, d.now)?;
    let fee = bank.send_out_fee(ask.user_id);
    let total = amount
        .checked_add(fee.unwrap_or(Amount::ZERO))
        .ok_or_else(|| refuse("bank.ramp_invalid_amount", "That amount is too large"))?;
    if total > withdrawable {
        return Err(refuse(
            "bank.partner_send_over_withdrawable",
            format!(
                "{} lets {} {asset} go now, so at most that can leave your balance, its fee included. Nothing was sent",
                bank.label(),
                format_amount(withdrawable)
            ),
        ));
    }
    Ok(Quote {
        asset_id: asset,
        network_id: network,
        network_label: label.clone(),
        address,
        amount,
        fee,
        withdrawable,
        held_at: bank.label(),
    })
}

/// The address-book gate every send out to an outside address passes, as svc-pay's withdrawal does: the address saved
/// for this coin on this network, approved by its emailed link or another device, and past its cooling-off.
fn address_ready(
    d: &Deps<'_>,
    user_id: &str,
    asset: &str,
    network: &str,
    label: &str,
    address: &str,
) -> Result<(), Refusal> {
    let book = Book {
        store: d.store,
        ledger: d.ledger,
        lock: d.transfers.lock.as_ref(),
        settings: &d.w.settings,
        now: d.now,
    };
    let s = sendable_state(&book, user_id, asset, network, address)?;
    let why = match s.state {
        "ready" => return Ok(()),
        "not_saved" => format!(
            "This address is not in your address book for {asset}. Save it there and approve it first"
        ),
        "other_network" => format!(
            "This address is saved for another network, not {label}. Save it for {label} first"
        ),
        "approval_pending" => {
            "This address has not been approved yet. Approve it from the link we emailed".to_owned()
        }
        "cooling" => format!(
            "This address is still in its cooling-off period{}",
            s.cooling_off_ends_at
                .map(|t| format!(", until {t}"))
                .unwrap_or_default()
        ),
        "cooling_unset" => {
            "No cooling-off period is published for new addresses, so none can be sent to yet"
                .to_owned()
        }
        "locked" => "Your security lock is on, so nothing can be sent while it holds".to_owned(),
        _ => "This saved address cannot be used".to_owned(),
    };
    Err(refuse(
        "bank.partner_send_address_not_ready",
        format!("{why}. Nothing was sent"),
    ))
}

/// The send's business key: this person's request.
pub fn send_key(user_id: &str, request_id: &str) -> String {
    format!("bank.partner-send:{user_id}:{request_id}")
}

/// Whether a retry asks the coin, network, address and amount of the send already made under its request, read as
/// `quote` reads them.
fn asks_what_was_made(ask: &Ask<'_>, made: &Move) -> bool {
    let Some(to) = &made.sent_to else {
        return false;
    };
    js_trim(ask.asset_id).to_uppercase() == made.from.asset_id
        && js_trim(ask.network_id).to_lowercase() == to.network_id
        && js_trim(ask.address).eq_ignore_ascii_case(&to.address)
        && parse_amount(js_trim(ask.amount)).ok() == Some(made.amount)
}

/// `start`: the same checks, the fee the person read, the locks open, then one send at the partner under the request.
pub fn start(
    d: &Deps<'_>,
    ask: &Ask<'_>,
    request_id: &str,
    fee_read: &str,
) -> Result<Json, Refusal> {
    let custody = d.partner.custody(d.store);
    let Some(bank) = custody.bank_for(ask.user_id) else {
        return Err(not_held());
    };
    let key = send_key(ask.user_id, request_id);
    // A retry of a send already made answers it, whatever has changed since (the balance it took, the fee now); a
    // retry asking other terms under its request is a conflict, and moves nothing.
    let made = bank.move_by_key(&key);
    if let Some(m) = &made
        && !asks_what_was_made(ask, m)
    {
        return Err(move_conflict(&key));
    }
    let q = match &made {
        Some(m) => Quote {
            asset_id: m.from.asset_id.clone(),
            network_id: m
                .sent_to
                .as_ref()
                .map(|t| t.network_id.clone())
                .unwrap_or_default(),
            network_label: String::new(),
            address: m
                .sent_to
                .as_ref()
                .map(|t| t.address.clone())
                .unwrap_or_default(),
            amount: m.amount,
            fee: Some(
                bank.move_by_key(&format!("{key}:fee"))
                    .map_or(Amount::ZERO, |f| f.amount),
            ),
            withdrawable: Amount::ZERO,
            held_at: bank.label(),
        },
        None => {
            let hold = d.transfers.lock.read(ask.user_id)?;
            assert_holds_open(&hold, "a withdrawal")?;
            crate::kyc_gates::assert_capability_active(
                d.transfers.kyc_gates.as_deref(),
                ask.user_id,
                "transfer_crypto",
                "a withdrawal",
            )?;
            quote(d, ask)?
        }
    };
    let Some(fee) = q.fee else {
        return Err(refuse(
            "bank.partner_send_fee_not_known",
            format!(
                "{} has not said its fee for this send, so nothing was sent",
                q.held_at
            ),
        ));
    };
    let read = parse_amount(js_trim(fee_read)).ok();
    if read != Some(fee) {
        return Err(refuse(
            "bank.partner_send_fee_changed",
            format!(
                "{}'s fee is now {} {}, not the fee you read. Read the fee again. Nothing was sent",
                q.held_at,
                format_amount(fee),
                q.asset_id
            ),
        ));
    }
    let req = SendOutRequest {
        key,
        from: AccountRef::main(ask.user_id, &q.asset_id),
        amount: q.amount,
        fee,
        sent_to: SentTo {
            network_id: q.network_id.clone(),
            address: q.address.clone(),
        },
    };
    let m = bank.send_out(&req, d.now)?;
    Ok(Json::obj([
        ("requestId", Json::str(request_id)),
        ("moveId", Json::str(&m.id)),
        ("status", Json::str("sent")),
        ("assetId", Json::str(&m.from.asset_id)),
        ("networkId", Json::str(&req.sent_to.network_id)),
        ("address", Json::str(&req.sent_to.address)),
        ("amount", Json::str(format_amount(m.amount))),
        ("fee", Json::str(format_amount(fee))),
        ("heldAt", Json::str(m.label)),
        ("sentAt", Json::str(m.moved_at.iso())),
    ]))
}

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

/// The send's calls; `None` for any other path.
pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    let path = ctx.call.path;
    if path != "ramps.partnerSend.quote" && path != "ramps.partnerSend.start" {
        return None;
    }
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let i = &ctx.input;
    let ask = Ask {
        user_id: user,
        asset_id: text(i, "assetId"),
        network_id: text(i, "networkId"),
        address: text(i, "address"),
        amount: text(i, "amount"),
    };
    let out = if path == "ramps.partnerSend.quote" {
        quote(d, &ask).map(|q| q.json())
    } else {
        start(d, &ask, text(i, "requestId"), text(i, "fee"))
    };
    Some(out.map(Some).map_err(|e| {
        to_trpc(e, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ADDRESS: &str = "0x52908400098527886E0F7030069857D2E4169EE7";

    fn made() -> Move {
        Move {
            id: "m1".to_owned(),
            key: send_key("u1", "r1"),
            from: AccountRef::main("u1", "USDT"),
            to: AccountRef::main("partner", "USDT"),
            amount: parse_amount("25").unwrap_or(Amount::ZERO),
            moved_at: service_kit::time::Instant::start_of_year(2026),
            label: "TEST partner bank",
            payees: None,
            sent_to: Some(SentTo {
                network_id: "base".to_owned(),
                address: ADDRESS.to_owned(),
            }),
        }
    }

    fn ask<'a>(
        asset_id: &'a str,
        network_id: &'a str,
        address: &'a str,
        amount: &'a str,
    ) -> Ask<'a> {
        Ask {
            user_id: "u1",
            asset_id,
            network_id,
            address,
            amount,
        }
    }

    #[test]
    fn a_retry_of_the_terms_made_is_the_same_send_as_quote_reads_them() {
        let m = made();
        assert!(asks_what_was_made(&ask("USDT", "base", ADDRESS, "25"), &m));
        assert!(asks_what_was_made(
            &ask(" usdt ", "BASE", &ADDRESS.to_lowercase(), "25.00"),
            &m
        ));
    }

    #[test]
    fn a_retry_with_another_amount_address_network_or_coin_is_not_the_send_made() {
        let m = made();
        for other in [
            ask("USDT", "base", ADDRESS, "30"),
            ask(
                "USDT",
                "base",
                "0x000000000000000000000000000000000000dEaD",
                "25",
            ),
            ask("USDT", "ethereum", ADDRESS, "25"),
            ask("USDC", "base", ADDRESS, "25"),
            ask("USDT", "base", ADDRESS, "not a number"),
        ] {
            assert!(!asks_what_was_made(&other, &m));
        }
        let mut no_send_out = m;
        no_send_out.sent_to = None;
        assert!(!asks_what_was_made(
            &ask("USDT", "base", ADDRESS, "25"),
            &no_send_out
        ));
    }
}
