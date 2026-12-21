//! Personal payment links and one-time links (PP-send-request-23, J-pay-09).
//!
//! A member makes one reusable personal link, or one-time links, each with an optional fixed amount, note and expiry,
//! and lists and revokes them. Anyone signed in resolves a link to its owner's handle and the amount. Paying a link is
//! a person-to-person send to the owner through `transfers.toUser` (`personal::answer`), called in and never
//! changed, so the send keeps its own terms, review, step-up, limits and money path. A link holds no money and
//! reserves nothing: it only ever pays an existing member, so nothing is held for anyone.
//!
//! A one-time link is spent once. The payer claims it under the link's row lock before the send, and the send's
//! transfer id is fixed by the link (`paylink:<linkId>`), so even a lost claim cannot let a second send through: the
//! ledger key and the send's row are the link's. A claim whose send is proven never to have happened is released, so
//! a payer who cannot pay does not burn the link; a claim whose send may still land is held. A personal link's
//! payment is keyed by the payer's own `payId` (`paylink:<linkId>:<payId>`).
//!
//! The service sets no lifetime and no cap on a link: its expiry is the owner's own choice, and the send's limits
//! are the transfer terms the owner of INTAFACED publishes.

pub mod store;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::{Instant, js_date};
use service_kit::trpc::TrpcError;

use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{self, in_tx, with};
use crate::transfers::{Deps, moves, personal, requests, terms};

use store::{Kind, LinkRow};

/// How long a claim's send may still be on its way after the claim: the send path's own bound
/// (`personal::POST_IN_FLIGHT_BOUND_MS`). Within it, another payer's claim is held whatever the records say.
pub const CLAIM_IN_FLIGHT_MS: i64 = personal::POST_IN_FLIGHT_BOUND_MS;

const ID_LEN: usize = 20;
const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";

/// A fresh link id: 20 characters of base32, 100 bits from the operating system's randomness. It names the link
/// and is what a QR code carries. It is never an idempotency key: a create is keyed by the owner's `clientKey`.
pub fn new_link_id() -> Result<String, Refusal> {
    let mut bytes = [0u8; ID_LEN];
    getrandom::fill(&mut bytes)
        .map_err(|e| Refusal::Other(format!("no randomness for a payment link id: {e}")))?;
    Ok(bytes
        .iter()
        .map(|b| char::from(ALPHABET.get(usize::from(b & 31)).copied().unwrap_or(b'a')))
        .collect())
}

pub fn is_link_id(s: &str) -> bool {
    s.len() == ID_LEN && s.bytes().all(|b| ALPHABET.contains(&b))
}

/// The one transfer id a one-time link can ever be paid under.
pub fn one_time_transfer_id(link_id: &str) -> String {
    format!("paylink:{link_id}")
}

/// A personal link's payment: the link and the payer's own key for this payment, a guid written without its dashes
/// in lower case, so the same key always names the same payment.
pub fn personal_transfer_id(link_id: &str, pay_id: &str) -> Option<String> {
    service_kit::tokens::is_guid(pay_id).then(|| {
        format!(
            "paylink:{link_id}:{}",
            pay_id.to_ascii_lowercase().replace('-', "")
        )
    })
}

pub fn not_found(link_id: &str) -> Refusal {
    refuse(
        "bank.pay_link_not_found",
        format!("Payment link {link_id} not found (bank.pay_link_not_found)"),
    )
}

fn revoked() -> Refusal {
    refuse(
        "bank.pay_link_revoked",
        "Its owner revoked this payment link, so nothing was sent (bank.pay_link_revoked)",
    )
}

fn expired() -> Refusal {
    refuse(
        "bank.pay_link_expired",
        "This payment link has expired, so nothing was sent (bank.pay_link_expired)",
    )
}

fn spent() -> Refusal {
    refuse(
        "bank.pay_link_spent",
        "This one-time payment link has already been paid, so nothing was sent (bank.pay_link_spent)",
    )
}

fn conflict(key: &str) -> Refusal {
    refuse(
        "bank.pay_link_conflict",
        format!("Link key {key} was already used on different terms (bank.pay_link_conflict)"),
    )
}

/// A revoked or expired link refuses with its own code; the claimant of a one-time link is let through by the caller.
fn assert_open(row: &LinkRow, now: Instant) -> Result<(), Refusal> {
    if row.status == "revoked" {
        return Err(revoked());
    }
    if row.expires_at.is_some_and(|e| e.0 <= now.0) {
        return Err(expired());
    }
    Ok(())
}

pub struct NewLink<'a> {
    pub owner: &'a str,
    pub kind: Kind,
    pub client_key: &'a str,
    pub asset_id: Option<&'a str>,
    pub amount: Option<Amount>,
    pub note: Option<&'a str>,
    pub expires_at: Option<Instant>,
}

fn same_link(row: &LinkRow, ask: &NewLink<'_>, note: Option<&str>) -> bool {
    row.kind == ask.kind
        && row.asset_id.as_deref() == ask.asset_id
        && row.amount == ask.amount
        && row.note.as_deref() == note
        && row.expires_at == ask.expires_at
}

fn personal_exists(link_id: &str) -> Refusal {
    refuse(
        "bank.pay_link_personal_exists",
        format!(
            "You already have a personal payment link ({link_id}); revoke it to make another (bank.pay_link_personal_exists)"
        ),
    )
}

pub fn create(d: &Deps<'_>, ask: &NewLink<'_>) -> Result<Json, Refusal> {
    let now = d.now;
    let note = requests::plain_note(ask.note)?;
    if ask.amount.is_some() && ask.asset_id.is_none() {
        return Err(refuse(
            "bank.pay_link_amount_needs_asset",
            "A link with a fixed amount names its asset (bank.pay_link_amount_needs_asset)",
        ));
    }
    if ask.expires_at.is_some_and(|e| e.0 <= now.0) {
        return Err(refuse(
            "bank.pay_link_expiry_past",
            "A link's expiry is in the future (bank.pay_link_expiry_past)",
        ));
    }
    if let Some(prior) = with(d.store, |c| store::by_key(c, ask.owner, ask.client_key))? {
        if !same_link(&prior, ask, note.as_deref()) {
            return Err(conflict(ask.client_key));
        }
        return Ok(store::view(&prior, now));
    }
    moves::assert_can_receive(d, ask.owner)?;
    if ask.kind == Kind::Personal
        && let Some(live) = with(d.store, |c| store::live_personal(c, ask.owner))?
    {
        return Err(personal_exists(&live.link_id));
    }
    for _ in 0..3 {
        let link_id = new_link_id()?;
        let inserted = with(d.store, |c| {
            store::insert(c, &link_id, ask, note.as_deref(), now)
        })?;
        if let Some(row) = inserted {
            return Ok(store::view(&row, now));
        }
        if let Some(prior) = with(d.store, |c| store::by_key(c, ask.owner, ask.client_key))? {
            if !same_link(&prior, ask, note.as_deref()) {
                return Err(conflict(ask.client_key));
            }
            return Ok(store::view(&prior, now));
        }
        if ask.kind == Kind::Personal
            && let Some(live) = with(d.store, |c| store::live_personal(c, ask.owner))?
        {
            return Err(personal_exists(&live.link_id));
        }
    }
    Err(Refusal::Other(
        "three fresh payment link ids were all taken".to_owned(),
    ))
}

pub fn list(d: &Deps<'_>, owner: &str, limit: i64) -> Result<Json, Refusal> {
    let rows = with(d.store, |c| store::of_owner(c, owner, limit))?;
    Ok(Json::Array(
        rows.iter().map(|row| store::view(row, d.now)).collect(),
    ))
}

pub fn revoke(d: &Deps<'_>, owner: &str, link_id: &str) -> Result<Json, Refusal> {
    let row = with(d.store, |c| store::revoke(c, owner, link_id, d.now))?;
    match row {
        Some(row) if row.owner_user_id == owner => Ok(store::view(&row, d.now)),
        _ => Err(not_found(link_id)),
    }
}

fn payee_handle(d: &Deps<'_>, owner: &str) -> Result<String, Refusal> {
    let Some(port) = d.w.handles.as_deref() else {
        return Err(refuse(
            "bank.party_handles_unset",
            "IDENTITY_URL is unset, so a payment link cannot name its payee (bank.party_handles_unset)",
        ));
    };
    match port.handle_of(owner) {
        Ok(Some(handle)) => Ok(handle),
        Ok(None) => Err(refuse(
            "bank.recipient_cannot_receive",
            "This recipient cannot receive payments",
        )),
        Err(_) => Err(refuse(
            "bank.party_handles_unavailable",
            "Identity did not answer a handle lookup, so the link's payee is unknown (bank.party_handles_unavailable)",
        )),
    }
}

pub fn resolve(d: &Deps<'_>, viewer: &str, link_id: &str) -> Result<Json, Refusal> {
    let row = with(d.store, |c| store::by_id(c, link_id))?.ok_or_else(|| not_found(link_id))?;
    assert_open(&row, d.now)?;
    if row.kind == Kind::OneTime && (row.claimed_by.is_some() || row.paid_count > 0) {
        return Err(spent());
    }
    let handle = payee_handle(d, &row.owner_user_id)?;
    let opt = |v: Option<String>| v.map_or(Json::Null, Json::str);
    Ok(Json::obj([
        ("linkId", Json::str(row.link_id.clone())),
        ("kind", Json::str(row.kind.name())),
        ("payeeUserId", Json::str(row.owner_user_id.clone())),
        ("payeeHandle", Json::str(handle)),
        ("assetId", opt(row.asset_id.clone())),
        ("amount", opt(row.amount.map(format_amount))),
        ("note", opt(row.note.clone())),
        ("expiresAt", opt(row.expires_at.map(Instant::iso))),
        ("yours", Json::Bool(row.owner_user_id == viewer)),
    ]))
}

pub struct PayAsk<'a> {
    pub link_id: &'a str,
    pub from_space_id: &'a str,
    pub pay_id: Option<&'a str>,
    pub amount: Option<&'a str>,
    pub note: Option<&'a str>,
    pub step_up_approval_id: Option<&'a str>,
}

/// What the payer sends: the link's fixed amount, which they cannot change, or the amount they name.
fn amount_to_send(row: &LinkRow, asked: Option<&str>) -> Result<String, Refusal> {
    match (row.amount, asked) {
        (Some(fixed), None) => Ok(format_amount(fixed)),
        (Some(fixed), Some(text)) => {
            if parse_amount(text).map_err(Refusal::Other)? == fixed {
                Ok(text.to_owned())
            } else {
                Err(refuse(
                    "bank.pay_link_amount_fixed",
                    format!(
                        "This link asks for exactly {} {}; that amount cannot be changed (bank.pay_link_amount_fixed)",
                        format_amount(fixed),
                        row.asset_id.as_deref().unwrap_or_default()
                    ),
                ))
            }
        }
        (None, Some(text)) => Ok(text.to_owned()),
        (None, None) => Err(refuse(
            "bank.pay_link_amount_unset",
            "This link names no amount, so the payer names one (bank.pay_link_amount_unset)",
        )),
    }
}

pub fn pay(d: &Deps<'_>, ctx: &Ctx<'_>, ask: &PayAsk<'_>) -> Result<Json, Refusal> {
    let Some(principal) = ctx.principal else {
        return Err(Refusal::Other("payLinks.pay has no principal".to_owned()));
    };
    let payer = principal.user_id.as_str();
    let row =
        with(d.store, |c| store::by_id(c, ask.link_id))?.ok_or_else(|| not_found(ask.link_id))?;
    if row.owner_user_id == payer {
        return Err(refuse(
            "bank.pay_link_self",
            "You cannot pay your own payment link (bank.pay_link_self)",
        ));
    }
    let transfer_id = match row.kind {
        Kind::OneTime => one_time_transfer_id(&row.link_id),
        Kind::Personal => ask
            .pay_id
            .and_then(|p| personal_transfer_id(&row.link_id, p))
            .ok_or_else(|| {
                refuse(
                    "bank.pay_link_pay_id_unset",
                    "Paying a personal link names a payId for this payment (bank.pay_link_pay_id_unset)",
                )
            })?,
    };
    let amount = amount_to_send(&row, ask.amount)?;
    let from = with(d.store, |c| space::get(c, ask.from_space_id))?;
    if let Some(asset) = &row.asset_id
        && *asset != from.asset_id
    {
        return Err(refuse(
            "bank.pay_link_asset_mismatch",
            format!(
                "This link is paid in {asset}, not {} (bank.pay_link_asset_mismatch)",
                from.asset_id
            ),
        ));
    }
    let note = ask.note.or(row.note.as_deref());
    // A send this payer already made under this id is answered again by the send path, whatever became of the link.
    let replay = with(d.store, |c| personal::by_id(c, &transfer_id))?
        .is_some_and(|t| t.from_user_id == payer);
    if !replay {
        match row.kind {
            Kind::OneTime => {
                sweep_stale_claim(d, &row, payer, &transfer_id)?;
                claim(d, &row.link_id, payer, &transfer_id)?;
            }
            Kind::Personal => assert_open(&row, d.now)?,
        }
    }
    let sent = send_to_owner(
        d,
        ctx,
        &ToOwner {
            transfer_id: &transfer_id,
            from_space_id: ask.from_space_id,
            owner: &row.owner_user_id,
            amount: &amount,
            note,
            step_up_approval_id: ask.step_up_approval_id,
        },
    );
    match sent {
        Ok(Json::Object(fields)) => {
            let mut out = vec![
                ("linkId".to_owned(), Json::str(row.link_id.clone())),
                ("transferId".to_owned(), Json::str(transfer_id)),
            ];
            out.extend(fields);
            Ok(Json::Object(out))
        }
        Ok(other) => Err(Refusal::Other(format!(
            "transfers.toUser answered {} for a payment link",
            other.compact()
        ))),
        Err(e) => {
            if row.kind == Kind::OneTime {
                release_if_unsent(d, &row.link_id, payer, &transfer_id, &from.asset_id);
            }
            Err(e)
        }
    }
}

/// Another payer's claim left a send reserved that the send path itself would now abandon (`sweep_stale`): reserved
/// past `terms::STALE_RESERVATION_MS`, with nothing on the ledger or at the partner under its key. It is abandoned
/// through the send path's own `abandon`, so the claim below can be judged on the records alone. Nothing else is.
fn sweep_stale_claim(
    d: &Deps<'_>,
    row: &LinkRow,
    payer: &str,
    transfer_id: &str,
) -> Result<(), Refusal> {
    let (Some(holder), Some(claimed_at)) = (row.claimed_by.as_deref(), row.claimed_at) else {
        return Ok(());
    };
    if holder == payer || d.now.0 - claimed_at.0 < CLAIM_IN_FLIGHT_MS {
        return Ok(());
    }
    let Some(send) = with(d.store, |c| personal::by_id(c, transfer_id))? else {
        return Ok(());
    };
    let stale = send.status == "reserved"
        && send.from_user_id == holder
        && send.created_at.0 < d.now.0 - terms::STALE_RESERVATION_MS;
    if !stale {
        return Ok(());
    }
    let key = personal::send_key(transfer_id);
    if d.custody
        .bank_for(holder)
        .is_some_and(|p| p.move_by_key(&key).is_some())
        || d.ledger.tx_by_key(&key).map_err(Refusal::Other)?.is_some()
    {
        return Ok(());
    }
    personal::abandon(d, transfer_id, None)
}

/// Claims a one-time link for this payer under its row lock. The payer who holds the claim passes again (a retry of
/// the same payment); anyone else is refused while the claim's send may still land.
pub fn claim(d: &Deps<'_>, link_id: &str, payer: &str, transfer_id: &str) -> Result<(), Refusal> {
    let now = d.now;
    in_tx(d.store, |tx| {
        let row = store::lock(tx, link_id)?.ok_or_else(|| not_found(link_id))?;
        if row.claimed_by.as_deref() == Some(payer) {
            return Ok(());
        }
        assert_open(&row, now)?;
        match (&row.claimed_by, row.claimed_at) {
            (Some(_), Some(at)) if now.0 - at.0 < CLAIM_IN_FLIGHT_MS => return Err(spent()),
            (Some(holder), _) => {
                if !proven_unsent(d, tx, transfer_id, holder)? {
                    return Err(spent());
                }
            }
            (None, _) => {
                if store::send_row_exists(tx, transfer_id)? {
                    return Err(spent());
                }
            }
        }
        store::set_claim(tx, link_id, payer, transfer_id, now)
    })
}

/// True only when nothing was or can still be sent under `transfer_id`: no send row, no review that is not
/// rejected, and nothing on the ledger or at the holder's partner bank under the send's key. Anything else, an
/// unreadable ledger included, keeps the claim.
fn proven_unsent(
    d: &Deps<'_>,
    c: &mut impl postgres::GenericClient,
    transfer_id: &str,
    holder: &str,
) -> Result<bool, Refusal> {
    if store::send_row_exists(c, transfer_id)? || store::live_review_exists(c, transfer_id)? {
        return Ok(false);
    }
    let key = personal::send_key(transfer_id);
    if let Some(p) = d.custody.bank_for(holder)
        && p.move_by_key(&key).is_some()
    {
        return Ok(false);
    }
    match d.ledger.tx_by_key(&key) {
        Ok(None) => Ok(true),
        Ok(Some(_)) | Err(_) => Ok(false),
    }
}

/// After the payer's send failed: frees their claim when the send is proven never to have happened, so the link can
/// still be paid. The payer's send lock is taken too, so a retry of theirs cannot reserve between the proof and the
/// release. Whatever this cannot prove leaves the claim held; a claim held too long is judged again by the next payer.
fn release_if_unsent(d: &Deps<'_>, link_id: &str, payer: &str, transfer_id: &str, asset_id: &str) {
    let released = in_tx(d.store, |tx| {
        let Some(row) = store::lock(tx, link_id)? else {
            return Ok(false);
        };
        if row.claimed_by.as_deref() != Some(payer)
            || row.claim_transfer_id.as_deref() != Some(transfer_id)
        {
            return Ok(false);
        }
        personal::lock_sender(tx, payer, asset_id)?;
        if !proven_unsent(d, tx, transfer_id, payer)? {
            return Ok(false);
        }
        store::clear_claim(tx, link_id, payer, d.now)?;
        Ok(true)
    });
    if let Err(e) = released {
        eprintln!(
            "{}",
            Json::obj([
                ("level", Json::str("error")),
                ("service", Json::str("svc-bank")),
                ("event", Json::str("bank.pay_link_release_failed")),
                ("linkId", Json::str(link_id)),
                ("detail", Json::str(format!("{e:?}"))),
            ])
            .compact()
        );
    }
}

struct ToOwner<'a> {
    transfer_id: &'a str,
    from_space_id: &'a str,
    owner: &'a str,
    amount: &'a str,
    note: Option<&'a str>,
    step_up_approval_id: Option<&'a str>,
}

/// The send, exactly as `transfers.toUser` makes it: its input check, its handler and its answer. The door already
/// admitted this caller under the same access `transfers.toUser` asks for.
fn send_to_owner(d: &Deps<'_>, ctx: &Ctx<'_>, s: &ToOwner<'_>) -> Result<Json, Refusal> {
    let call = crate::door::call("transfers.toUser")
        .ok_or_else(|| Refusal::Other("the door holds no transfers.toUser".to_owned()))?;
    let mut fields = vec![
        ("transferId".to_owned(), Json::str(s.transfer_id)),
        ("fromSpaceId".to_owned(), Json::str(s.from_space_id)),
        ("toUserId".to_owned(), Json::str(s.owner)),
        ("amount".to_owned(), Json::str(s.amount)),
    ];
    if let Some(n) = s.note {
        fields.push(("note".to_owned(), Json::str(n)));
    }
    if let Some(a) = s.step_up_approval_id {
        fields.push(("stepUpApprovalId".to_owned(), Json::str(a)));
    }
    let input = Json::Object(fields);
    let value = match crate::door::inputs::parse(call.path, Some(&input)).map_err(Refusal::Other)? {
        Ok(v) => v,
        Err(refused) => {
            return Err(Refusal::Trpc(TrpcError::plain(
                "BAD_REQUEST",
                refused.message(),
            )));
        }
    };
    let inner = Ctx {
        call,
        input: value,
        principal: ctx.principal,
        region: ctx.region,
        jurisdiction: ctx.jurisdiction,
        now: ctx.now,
    };
    personal::answer(d, &inner).unwrap_or_else(|| {
        Err(Refusal::Other(
            "transfers.toUser went unanswered".to_owned(),
        ))
    })
}

fn text<'v>(v: &'v service_kit::schema::Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let path = ctx.call.path.strip_prefix("payLinks.")?;
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    let link_id = text(input, "linkId");
    Some(match path {
        "create" => (|| {
            let kind = Kind::parse(text(input, "kind"))
                .ok_or_else(|| Refusal::Other("kind is no link kind".to_owned()))?;
            let amount = input
                .get("amount")
                .as_str()
                .map(parse_amount)
                .transpose()
                .map_err(Refusal::Other)?;
            let expires_at = match input.get("expiresAt").as_str() {
                Some(t) => Some(
                    js_date(t).ok_or_else(|| Refusal::Other("expiresAt is no date".to_owned()))?,
                ),
                None => None,
            };
            create(
                d,
                &NewLink {
                    owner: user,
                    kind,
                    client_key: text(input, "clientKey"),
                    asset_id: input.get("assetId").as_str(),
                    amount,
                    note: input.get("note").as_str(),
                    expires_at,
                },
            )
        })(),
        "list" => list(
            d,
            user,
            input
                .get("limit")
                .as_number()
                .and_then(service_kit::json::whole)
                .unwrap_or(1),
        ),
        "revoke" => revoke(d, user, link_id),
        "resolve" => resolve(d, user, link_id),
        "pay" => pay(
            d,
            ctx,
            &PayAsk {
                link_id,
                from_space_id: text(input, "fromSpaceId"),
                pay_id: input.get("payId").as_str(),
                amount: input.get("amount").as_str(),
                note: input.get("note").as_str(),
                step_up_approval_id: input.get("stepUpApprovalId").as_str(),
            },
        ),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    // Catches: a link id drawn short, from a fixed seed or outside its alphabet, so a stranger could guess a link and read its payee, or the table refuses it; the schema checks only the shape of an id it is given, never how one is drawn.
    #[test]
    fn a_link_id_is_twenty_base32_characters_and_two_are_never_alike() {
        let a = new_link_id().unwrap();
        let b = new_link_id().unwrap();
        assert!(is_link_id(&a), "{a}");
        assert!(is_link_id(&b), "{b}");
        assert_ne!(a, b);
        assert!(!is_link_id("ABCDEFGHIJKLMNOPQRST"));
        assert!(!is_link_id("abcdefghijklmnopqrs1"));
        assert!(!is_link_id("abcdefghijklmnopqrs"));
    }

    // Catches: a payment key that drifts (a one-time link keyed by payer, a pay id whose case or dashes make a second key, or one past 64 characters that the send refuses), letting a link be paid twice or never; types see only strings.
    #[test]
    fn a_one_time_link_has_one_transfer_id_and_a_personal_payment_one_per_pay_id() {
        let link = "abcdefghijklmnopqrst";
        assert_eq!(one_time_transfer_id(link), "paylink:abcdefghijklmnopqrst");
        let upper = personal_transfer_id(link, "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE").unwrap();
        let lower = personal_transfer_id(link, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee").unwrap();
        assert_eq!(upper, lower);
        assert_eq!(
            lower,
            "paylink:abcdefghijklmnopqrst:aaaaaaaabbbb4ccc8dddeeeeeeeeeeee"
        );
        assert!(lower.len() <= 64, "a transfer id is at most 64 characters");
        assert_eq!(personal_transfer_id(link, "not-a-guid"), None);
    }
}
