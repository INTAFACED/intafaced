//! Founder reconciliation of partner pay-ins for one period (`ops.partnerPayInRecon`, J-ops-console-27 #8):
//! compares our chain-observed confirmed pay-ins (`PayInRail`) against the partner's own book (`TestPartner::book`),
//! line by line and by asset total, to the cent. Read only: never posts to the ledger and never mutates the partner's
//! book. Nothing compared is `nothing_to_compare` (never `matched`), an unwired or unavailable partner is `unknown`,
//! and any mismatch — missing at the partner, missing in our records, or differing by even the smallest unit — is a
//! break row.

use std::collections::BTreeMap;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::partner::pay_in::{self, Kept, PayInRail};
use crate::partner::record::RECORD_ID;
use crate::partner::{LABEL, Move, TestPartner, refuse};

/// Prefix of every on-chain pay-in move key credited on the partner's book.
pub const PAY_IN_KEY_PREFIX: &str = "bank.pay-in:";
/// Maximum period one reconciliation read may span (93 days, matching `admin.builderFees.recon`).
const MAX_WINDOW_MS: i64 = 93 * 86_400_000;

fn signed(a: Amount) -> String {
    if a < Amount::ZERO {
        format!("-{}", format_amount(-a))
    } else {
        format_amount(a)
    }
}

fn unknown_side(
    partner_id: Option<&str>,
    display_name: Option<&str>,
    test: Option<bool>,
    code: &str,
    message: &str,
) -> Json {
    Json::obj([
        ("state", Json::str("unknown")),
        ("partnerId", partner_id.map_or(Json::Null, Json::str)),
        ("displayName", display_name.map_or(Json::Null, Json::str)),
        ("test", test.map_or(Json::Null, Json::Bool)),
        ("code", Json::str(code)),
        ("message", Json::str(message)),
    ])
}

#[derive(Default)]
struct AssetTotals {
    app: Amount,
    partner: Amount,
    all_matched: bool,
}

struct Line {
    key: String,
    user_id: String,
    asset_id: String,
    at: Instant,
    app_amount: Option<Amount>,
    partner_amount: Option<Amount>,
    partner_asset_id: Option<String>,
    status: &'static str,
}

/// Validates `[from, to)` and compares our confirmed pay-ins with the partner's own book. Read only.
pub fn recon(
    partner: Option<&TestPartner>,
    rail: Option<&PayInRail>,
    from: Instant,
    to: Instant,
    now: Instant,
) -> Result<Json, Refusal> {
    if from >= to {
        return Err(refuse(
            "bank.validation_failed",
            "The period must start before it ends",
        ));
    }
    if to.0.saturating_sub(from.0) > MAX_WINDOW_MS {
        return Err(refuse(
            "bank.validation_failed",
            "The reconciliation period may cover at most 93 days",
        ));
    }
    let period_open = to > now;
    let envelope = |side: Json| {
        Json::obj([
            ("from", Json::str(from.iso())),
            ("to", Json::str(to.iso())),
            ("periodOpen", Json::Bool(period_open)),
            ("partner", side),
        ])
    };
    let (Some(partner), Some(rail)) = (partner, rail) else {
        return Ok(envelope(unknown_side(
            None,
            None,
            None,
            "bank.no_partner_bank",
            "No partner pay-in rail is wired, so partner pay-ins are not known.",
        )));
    };

    // Take one atomic snapshot using PayInRail::poll's lock order (rail then partner), so reconciliation and polling
    // cannot deadlock and cannot read a torn state across the two books.
    let snap = rail.recon_snapshot(partner, PAY_IN_KEY_PREFIX, from, to);

    if snap.partner_down {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(LABEL),
            Some(true),
            "bank.partner_unavailable",
            "The partner could not be read, so its pay-ins are not known.",
        )));
    }

    let Some(polled_at) = snap.last_poll_ok_at else {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(LABEL),
            Some(true),
            "bank.chain_unavailable",
            "The chain has not completed a pay-in scan yet, so our pay-in record is not known.",
        )));
    };
    if snap.last_poll_error.is_some() {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(LABEL),
            Some(true),
            "bank.chain_unavailable",
            "The last chain pay-in scan failed, so our pay-in record is not known.",
        )));
    }
    if polled_at < from || (to <= now && polled_at < to) {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(LABEL),
            Some(true),
            "bank.chain_unavailable",
            "Our pay-in chain scan has not yet covered the requested period.",
        )));
    }
    let read_through = if polled_at < to { polled_at } else { to };

    let mut merged: BTreeMap<String, (Option<Kept>, Option<Move>)> = BTreeMap::new();
    for k in snap.app_confirmed_in_period {
        let p = snap.partner_by_key.get(&k.key).cloned();
        merged.insert(k.key.clone(), (Some(k), p));
    }
    for m in snap.partner_in_period {
        if merged.contains_key(&m.key) {
            continue;
        }
        let a = snap.app_by_key.get(&m.key).cloned();
        merged.insert(m.key.clone(), (a, Some(m)));
    }

    let mut lines: Vec<Line> = Vec::with_capacity(merged.len());
    let mut totals: BTreeMap<String, AssetTotals> = BTreeMap::new();
    let add_amount = |slot: &mut Amount, delta: Amount| -> Result<(), Refusal> {
        *slot = slot
            .checked_add(delta)
            .ok_or_else(|| Refusal::Other("partner pay-in recon total overflowed".to_owned()))?;
        Ok(())
    };

    for (key, (app, partner_move)) in merged {
        let status = match (&app, &partner_move) {
            (Some(_), None) => "not_reported_by_partner",
            (None, Some(_)) => "not_in_app",
            (Some(a), Some(p)) => {
                if a.amount == p.amount
                    && p.to.asset_id == pay_in::ASSET
                    && p.to.user_id == a.user_id
                {
                    "matched"
                } else {
                    "amounts_differ"
                }
            }
            (None, None) => continue,
        };
        let asset_id = app
            .as_ref()
            .map(|_| pay_in::ASSET.to_owned())
            .or_else(|| partner_move.as_ref().map(|p| p.to.asset_id.clone()))
            .unwrap_or_else(|| pay_in::ASSET.to_owned());
        let user_id = app
            .as_ref()
            .map(|a| a.user_id.clone())
            .or_else(|| partner_move.as_ref().map(|p| p.to.user_id.clone()))
            .unwrap_or_default();
        let at = app
            .as_ref()
            .map(|a| a.seen_at)
            .or_else(|| partner_move.as_ref().map(|p| p.moved_at))
            .unwrap_or(now);

        // Each side adds into its own asset so two assets never net against each other.
        if let Some(a) = &app {
            let entry = totals
                .entry(pay_in::ASSET.to_owned())
                .or_insert(AssetTotals {
                    app: Amount::ZERO,
                    partner: Amount::ZERO,
                    all_matched: true,
                });
            add_amount(&mut entry.app, a.amount)?;
            if status != "matched" {
                entry.all_matched = false;
            }
        }
        if let Some(p) = &partner_move {
            let entry = totals.entry(p.to.asset_id.clone()).or_insert(AssetTotals {
                app: Amount::ZERO,
                partner: Amount::ZERO,
                all_matched: true,
            });
            add_amount(&mut entry.partner, p.amount)?;
            if status != "matched" {
                entry.all_matched = false;
            }
        }

        lines.push(Line {
            key,
            user_id,
            asset_id,
            at,
            app_amount: app.as_ref().map(|a| a.amount),
            partner_amount: partner_move.as_ref().map(|p| p.amount),
            partner_asset_id: partner_move.as_ref().map(|p| p.to.asset_id.clone()),
            status,
        });
    }

    lines.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.key.cmp(&b.key)));

    let mut total_rows: Vec<(bool, Json)> = Vec::with_capacity(totals.len());
    for (asset_id, t) in totals {
        let diff = t
            .partner
            .checked_sub(t.app)
            .ok_or_else(|| Refusal::Other("partner pay-in recon diff overflowed".to_owned()))?;
        let matched = t.all_matched && diff == Amount::ZERO;
        total_rows.push((
            matched,
            Json::obj([
                ("assetId", Json::str(asset_id)),
                ("appTotal", Json::str(format_amount(t.app))),
                ("partnerTotal", Json::str(format_amount(t.partner))),
                ("difference", Json::str(signed(diff))),
                ("matched", Json::Bool(matched)),
            ]),
        ));
    }

    let compared = lines.len();
    let verdict = if lines.is_empty() {
        "nothing_to_compare"
    } else if lines.iter().all(|l| l.status == "matched") && total_rows.iter().all(|(m, _)| *m) {
        "matched"
    } else {
        "break"
    };
    let matched = verdict == "matched";

    let line_json: Vec<Json> = lines
        .into_iter()
        .map(|l| {
            Json::obj([
                ("key", Json::str(l.key)),
                ("userId", Json::str(l.user_id)),
                ("assetId", Json::str(l.asset_id)),
                ("at", Json::str(l.at.iso())),
                (
                    "appAmount",
                    l.app_amount
                        .map_or(Json::Null, |a| Json::str(format_amount(a))),
                ),
                (
                    "partnerAmount",
                    l.partner_amount
                        .map_or(Json::Null, |a| Json::str(format_amount(a))),
                ),
                (
                    "partnerAssetId",
                    l.partner_asset_id.map_or(Json::Null, Json::str),
                ),
                ("status", Json::str(l.status)),
            ])
        })
        .collect();

    Ok(envelope(Json::obj([
        ("state", Json::str("read")),
        ("partnerId", Json::str(RECORD_ID)),
        ("displayName", Json::str(LABEL)),
        ("test", Json::Bool(true)),
        ("asOf", Json::str(read_through.iso())),
        ("verdict", Json::str(verdict)),
        ("matched", Json::Bool(matched)),
        (
            "compared",
            Json::int(i64::try_from(compared).unwrap_or(i64::MAX)),
        ),
        (
            "totals",
            Json::Array(total_rows.into_iter().map(|(_, j)| j).collect()),
        ),
        ("lines", Json::Array(line_json)),
    ])))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::indexing_slicing, reason = "a test")]
    use std::sync::{Arc, Mutex};

    use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
    use service_kit::money::parse_amount;
    use service_kit::schema::Value;

    use super::*;
    use crate::partner::AccountRef;

    const TOKEN: &str = "0x00000000000000000000000000000000000000aa";
    const TRANSFER_TOPIC: &str =
        "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const SENDER_TOPIC: &str = "0x0000000000000000000000001111111111111111111111111111111111111111";

    #[derive(Clone, Default)]
    struct ChainState {
        head: u64,
        logs: Vec<Json>,
        fail_rpc: bool,
    }

    struct FakeChain(Arc<Mutex<ChainState>>);

    impl Fetch for FakeChain {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            let body = service_kit::json::parse(req.body.as_deref().unwrap_or("{}")).unwrap();
            let method = match body.get("method") {
                Some(Json::String(s)) => s.as_str(),
                _ => "",
            };
            let state = self.0.lock().unwrap();
            if state.fail_rpc {
                return Err(FetchError {
                    message: "simulated rpc failure".to_owned(),
                });
            }
            let result = match method {
                "eth_blockNumber" => Json::str(format!("0x{:x}", state.head)),
                "eth_getLogs" => Json::Array(state.logs.clone()),
                _ => Json::Null,
            };
            Ok(HttpResponse {
                status: 200,
                body: Json::obj([("jsonrpc", Json::str("2.0")), ("result", result)]).compact(),
            })
        }
    }

    fn transfer_log(to: &str, units: u128, tx_hash: &str, block: u64, log_index: u64) -> Json {
        let padded_to = format!("0x{}{}", "0".repeat(24), &to[2..]);
        Json::obj([
            ("address", Json::str(TOKEN)),
            (
                "topics",
                Json::Array(vec![
                    Json::str(TRANSFER_TOPIC),
                    Json::str(SENDER_TOPIC),
                    Json::str(padded_to),
                ]),
            ),
            ("data", Json::str(format!("0x{units:x}"))),
            ("transactionHash", Json::str(tx_hash)),
            ("blockNumber", Json::str(format!("0x{block:x}"))),
            ("logIndex", Json::str(format!("0x{log_index:x}"))),
            ("removed", Json::Bool(false)),
        ])
    }

    fn setup() -> (TestPartner, PayInRail, Arc<Mutex<ChainState>>) {
        let chain = Arc::new(Mutex::new(ChainState {
            head: 100,
            logs: Vec::new(),
            fail_rpc: false,
        }));
        let partner = TestPartner::new().unwrap();
        let rail = pay_in::for_stack(
            true,
            Some("http://127.0.0.1:8545"),
            Some("31337"),
            Some(TOKEN),
            Box::new(FakeChain(Arc::clone(&chain))),
        )
        .unwrap()
        .unwrap();
        (partner, rail, chain)
    }

    fn t(ms: i64) -> Instant {
        Instant(1_760_000_000_000 + ms)
    }

    #[test]
    fn matched_pay_in_passes_to_the_cent_and_is_read_only() {
        let (partner, rail, chain) = setup();
        let addr = rail.route("user-1");
        let tx = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        // First poll sets baseline `from = head + 1 = 101`.
        rail.poll(&partner, || t(0)).unwrap();
        {
            let mut c = chain.lock().unwrap();
            c.head = 101;
            c.logs.push(transfer_log(&addr, 19_750_000, tx, 101, 0));
        }
        // Seen at block 101 (1 confirmation): pending, not yet due.
        rail.poll(&partner, || t(1_000)).unwrap();
        let pending = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(2_000)).unwrap();
        assert_eq!(
            pending.get("partner").unwrap().get("verdict"),
            Some(&Json::str("nothing_to_compare"))
        );
        assert_eq!(
            pending.get("partner").unwrap().get("matched"),
            Some(&Json::Bool(false))
        );

        // Mine 11 more blocks (block 112 => 12 confirmations): partner credits 19.75 USDC.
        chain.lock().unwrap().head = 112;
        rail.poll(&partner, || t(5_000)).unwrap();
        let moves_before = partner.lock().book.moves_held();
        let out = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        let p = out.get("partner").unwrap();
        assert_eq!(p.get("state"), Some(&Json::str("read")));
        assert_eq!(p.get("verdict"), Some(&Json::str("matched")));
        assert_eq!(p.get("matched"), Some(&Json::Bool(true)));
        assert_eq!(p.get("compared"), Some(&Json::int(1)));
        let totals = match p.get("totals") {
            Some(Json::Array(a)) => a,
            _ => panic!("totals"),
        };
        assert_eq!(totals.len(), 1);
        assert_eq!(totals[0].get("assetId"), Some(&Json::str("USDC")));
        assert_eq!(totals[0].get("appTotal"), Some(&Json::str("19.75")));
        assert_eq!(totals[0].get("partnerTotal"), Some(&Json::str("19.75")));
        assert_eq!(totals[0].get("difference"), Some(&Json::str("0")));
        assert_eq!(totals[0].get("matched"), Some(&Json::Bool(true)));
        // Read-only: no move added or changed.
        assert_eq!(partner.lock().book.moves_held(), moves_before);
    }

    #[test]
    fn held_confirmed_pay_in_is_a_not_reported_by_partner_break_and_posts_nothing() {
        let (partner, rail, chain) = setup();
        let addr = rail.route("user-1");
        let tx = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        rail.poll(&partner, || t(0)).unwrap();
        {
            let mut s = partner.lock();
            let held = s.board.get("user-1").with(&Value::from_json(&Json::obj([(
                "payIn",
                Json::str("held"),
            )])));
            s.board.set("user-1", held);
        }
        {
            let mut c = chain.lock().unwrap();
            c.head = 112;
            c.logs.push(transfer_log(&addr, 1_000_000, tx, 101, 0));
        }
        rail.poll(&partner, || t(5_000)).unwrap();
        let key = format!("bank.pay-in:usdc:31337:{tx}:0");
        assert!(partner.lock().book.by_key(&key).is_none());

        let out = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        let p = out.get("partner").unwrap();
        assert_eq!(p.get("verdict"), Some(&Json::str("break")));
        assert_eq!(p.get("matched"), Some(&Json::Bool(false)));
        let lines = match p.get("lines") {
            Some(Json::Array(a)) => a,
            _ => panic!("lines"),
        };
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].get("key"), Some(&Json::str(&key)));
        assert_eq!(
            lines[0].get("status"),
            Some(&Json::str("not_reported_by_partner"))
        );
        assert_eq!(lines[0].get("appAmount"), Some(&Json::str("1")));
        assert_eq!(lines[0].get("partnerAmount"), Some(&Json::Null));
        // Still nothing credited on the partner's book by running recon.
        assert!(partner.lock().book.by_key(&key).is_none());
    }

    #[test]
    fn one_cent_mismatch_and_cancelling_mismatches_both_show_break_rows() {
        let (partner, rail, chain) = setup();
        let addr = rail.route("user-1");
        let tx1 = "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
        let tx2 = "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";
        rail.poll(&partner, || t(0)).unwrap();
        {
            let mut s = partner.lock();
            let held = s.board.get("user-1").with(&Value::from_json(&Json::obj([(
                "payIn",
                Json::str("held"),
            )])));
            s.board.set("user-1", held);
        }
        {
            let mut c = chain.lock().unwrap();
            c.head = 112;
            c.logs.push(transfer_log(&addr, 19_750_000, tx1, 101, 0));
            c.logs.push(transfer_log(&addr, 10_000_000, tx2, 101, 1));
        }
        rail.poll(&partner, || t(5_000)).unwrap();
        // Partner credits 19.74 (-0.01) on tx1 and 10.01 (+0.01) on tx2: totals cancel to 29.75, but both lines differ!
        let k1 = format!("bank.pay-in:usdc:31337:{tx1}:0");
        let k2 = format!("bank.pay-in:usdc:31337:{tx2}:1");
        {
            let mut s = partner.lock();
            s.receive(
                &AccountRef::main("user-1", "USDC"),
                &k1,
                parse_amount("19.74").unwrap(),
                t(5_000),
            )
            .unwrap();
            s.receive(
                &AccountRef::main("user-1", "USDC"),
                &k2,
                parse_amount("10.01").unwrap(),
                t(5_000),
            )
            .unwrap();
        }
        let out = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        let p = out.get("partner").unwrap();
        assert_eq!(p.get("verdict"), Some(&Json::str("break")));
        assert_eq!(p.get("matched"), Some(&Json::Bool(false)));
        let totals = match p.get("totals") {
            Some(Json::Array(a)) => a,
            _ => panic!("totals"),
        };
        assert_eq!(totals[0].get("difference"), Some(&Json::str("0")));
        assert_eq!(totals[0].get("matched"), Some(&Json::Bool(false)));
        let lines = match p.get("lines") {
            Some(Json::Array(a)) => a,
            _ => panic!("lines"),
        };
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].get("status"), Some(&Json::str("amounts_differ")));
        assert_eq!(lines[1].get("status"), Some(&Json::str("amounts_differ")));
    }

    #[test]
    fn extra_partner_move_not_in_app_is_a_break_and_unwired_or_down_is_unknown() {
        let (partner, rail, _chain) = setup();
        let extra_key = "bank.pay-in:usdc:31337:0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee:0";
        partner
            .lock()
            .receive(
                &AccountRef::main("user-1", "USDC"),
                extra_key,
                parse_amount("5").unwrap(),
                t(5_000),
            )
            .unwrap();
        // Before any chain scan has completed, recon refuses to claim read/break and reports unknown.
        let before_poll = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        assert_eq!(
            before_poll.get("partner").unwrap().get("state"),
            Some(&Json::str("unknown"))
        );
        assert_eq!(
            before_poll.get("partner").unwrap().get("code"),
            Some(&Json::str("bank.chain_unavailable"))
        );
        rail.poll(&partner, || t(5_000)).unwrap();
        let out = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        let p = out.get("partner").unwrap();
        assert_eq!(p.get("verdict"), Some(&Json::str("break")));
        let lines = match p.get("lines") {
            Some(Json::Array(a)) => a,
            _ => panic!("lines"),
        };
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].get("status"), Some(&Json::str("not_in_app")));
        assert_eq!(lines[0].get("appAmount"), Some(&Json::Null));
        assert_eq!(lines[0].get("partnerAmount"), Some(&Json::str("5")));

        // Partner down => unknown, never matched or zero.
        {
            let mut s = partner.lock();
            let down = s
                .board
                .get("user-1")
                .with(&Value::from_json(&Json::obj([("down", Json::Bool(true))])));
            s.board.set("user-1", down);
        }
        let down_out = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        assert_eq!(
            down_out.get("partner").unwrap().get("state"),
            Some(&Json::str("unknown"))
        );
        assert_eq!(
            down_out.get("partner").unwrap().get("code"),
            Some(&Json::str("bank.partner_unavailable"))
        );

        // No partner wired => unknown.
        let unwired = recon(None, None, t(0), t(60_000), t(10_000)).unwrap();
        assert_eq!(
            unwired.get("partner").unwrap().get("state"),
            Some(&Json::str("unknown"))
        );
        assert_eq!(
            unwired.get("partner").unwrap().get("code"),
            Some(&Json::str("bank.no_partner_bank"))
        );

        // Bad period => validation refusal.
        assert!(recon(Some(&partner), Some(&rail), t(10_000), t(10_000), t(10_000)).is_err());
        assert!(
            recon(
                Some(&partner),
                Some(&rail),
                t(0),
                t(MAX_WINDOW_MS + 1),
                t(10_000)
            )
            .is_err()
        );
    }

    #[test]
    fn failed_or_incomplete_chain_poll_returns_unknown_never_stale_green() {
        let (partner, rail, chain) = setup();
        let addr = rail.route("user-1");
        let tx = "0x1111111111111111111111111111111111111111111111111111111111111111";
        rail.poll(&partner, || t(0)).unwrap();
        {
            let mut c = chain.lock().unwrap();
            c.head = 112;
            c.logs.push(transfer_log(&addr, 5_000_000, tx, 101, 0));
        }
        rail.poll(&partner, || t(5_000)).unwrap();

        // Open period reports asOf equal to the last completed scan time, not request time.
        let open = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        let open_p = open.get("partner").unwrap();
        assert_eq!(open_p.get("verdict"), Some(&Json::str("matched")));
        assert_eq!(open_p.get("asOf"), Some(&Json::str(t(5_000).iso())));

        // Closed historical period [0, 20s) when scan only reached 5s => unknown (does not claim covered).
        let uncovered = recon(Some(&partner), Some(&rail), t(0), t(20_000), t(25_000)).unwrap();
        assert_eq!(
            uncovered.get("partner").unwrap().get("state"),
            Some(&Json::str("unknown"))
        );
        assert_eq!(
            uncovered.get("partner").unwrap().get("code"),
            Some(&Json::str("bank.chain_unavailable"))
        );

        // Next chain poll fails => even the open period turns unknown, never staying green on old data.
        chain.lock().unwrap().fail_rpc = true;
        assert!(rail.poll(&partner, || t(8_000)).is_err());
        let failed = recon(Some(&partner), Some(&rail), t(0), t(60_000), t(10_000)).unwrap();
        assert_eq!(
            failed.get("partner").unwrap().get("state"),
            Some(&Json::str("unknown"))
        );
        assert_eq!(
            failed.get("partner").unwrap().get("code"),
            Some(&Json::str("bank.chain_unavailable"))
        );

        // Once the chain recovers and scans past 20s, the closed period [0, 20s) reads green with asOf = 20s.
        chain.lock().unwrap().fail_rpc = false;
        rail.poll(&partner, || t(25_000)).unwrap();
        let recovered = recon(Some(&partner), Some(&rail), t(0), t(20_000), t(25_000)).unwrap();
        let rec_p = recovered.get("partner").unwrap();
        assert_eq!(rec_p.get("verdict"), Some(&Json::str("matched")));
        assert_eq!(rec_p.get("asOf"), Some(&Json::str(t(20_000).iso())));
    }

    #[test]
    fn held_pay_in_credited_in_next_period_stays_matched_in_both_periods() {
        let (partner, rail, chain) = setup();
        let addr = rail.route("user-1");
        let tx = "0x2222222222222222222222222222222222222222222222222222222222222222";
        rail.poll(&partner, || t(0)).unwrap();
        {
            let mut s = partner.lock();
            let held = s.board.get("user-1").with(&Value::from_json(&Json::obj([(
                "payIn",
                Json::str("held"),
            )])));
            s.board.set("user-1", held);
        }
        {
            let mut c = chain.lock().unwrap();
            c.head = 112;
            c.logs.push(transfer_log(&addr, 7_000_000, tx, 101, 0));
        }
        // Observed on chain in period 1 [0, 10s), still held at partner.
        rail.poll(&partner, || t(5_000)).unwrap();
        let p1_held = recon(Some(&partner), Some(&rail), t(0), t(10_000), t(8_000)).unwrap();
        assert_eq!(
            p1_held.get("partner").unwrap().get("verdict"),
            Some(&Json::str("break"))
        );

        // Hold released in period 2 [10s, 20s): partner credits with moved_at = 15s.
        {
            let mut s = partner.lock();
            let open = s.board.get("user-1").with(&Value::from_json(&Json::obj([(
                "payIn",
                Json::str("answered"),
            )])));
            s.board.set("user-1", open);
        }
        rail.poll(&partner, || t(15_000)).unwrap();

        // Period 1 still includes the pay-in by stable seen_at (5s) and matches the partner's credit by key.
        let p1_after = recon(Some(&partner), Some(&rail), t(0), t(10_000), t(16_000)).unwrap();
        let p1_side = p1_after.get("partner").unwrap();
        assert_eq!(p1_side.get("verdict"), Some(&Json::str("matched")));
        assert_eq!(p1_side.get("compared"), Some(&Json::int(1)));

        // Period 2 sees the partner move (15s) and matches our confirmed chain record by key.
        let p2_after = recon(Some(&partner), Some(&rail), t(10_000), t(20_000), t(16_000)).unwrap();
        let p2_side = p2_after.get("partner").unwrap();
        assert_eq!(p2_side.get("verdict"), Some(&Json::str("matched")));
        assert_eq!(p2_side.get("compared"), Some(&Json::int(1)));
    }
}
