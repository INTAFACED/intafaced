use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::time::Instant;

use super::Deps;
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{self, at, in_tx, pg, with};
use crate::transfers;

pub const SORTER_MAX_LEGS: usize = 10;
const FULL_BP: i64 = 10_000;
#[derive(Default, Clone)]
pub struct Wiring {
    pub min_credit: Option<String>,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring::default()
    }
}

pub fn parse_min_credit(raw: Option<&str>) -> Option<Amount> {
    let v = service_kit::money::js_trim(raw?);
    let (int, frac) = v.split_once('.').map_or((v, None), |(i, f)| (i, Some(f)));
    let ok = !int.is_empty()
        && int.bytes().all(|b| b.is_ascii_digit())
        && frac
            .is_none_or(|f| (1..=18).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()));
    if !ok {
        return None;
    }
    parse_amount(v).ok()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Leg {
    pub space_id: String,
    pub share_bp: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncomeSorter {
    pub id: String,
    pub user_id: String,
    pub asset_id: String,
    pub status: String,
    pub legs: Vec<Leg>,
    pub created_at: Instant,
    pub cancelled_at: Option<Instant>,
}

impl IncomeSorter {
    fn view(&self, leg: impl Fn(&Leg) -> Json) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            ("status", Json::str(self.status.clone())),
            ("legs", Json::Array(self.legs.iter().map(leg).collect())),
            ("createdAt", Json::str(self.created_at.iso())),
            (
                "cancelledAt",
                self.cancelled_at.map_or(Json::Null, |c| Json::str(c.iso())),
            ),
        ])
    }

    pub fn json(&self) -> Json {
        self.view(|l| {
            Json::obj([
                ("spaceId", Json::str(l.space_id.clone())),
                ("shareBp", Json::int(l.share_bp)),
            ])
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunLeg {
    pub position: i64,
    pub space_id: String,
    pub amount: Amount,
    pub status: String,
    pub ledger_tx_id: Option<String>,
    pub rejection_code: Option<String>,
    pub settled_at: Option<Instant>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    pub id: String,
    pub sorter_id: String,
    pub credit_transfer_id: String,
    pub credit_tx_id: String,
    pub credit_amount: Amount,
    pub credit_posted_at: Instant,
    pub skipped_reason: Option<String>,
    pub created_at: Instant,
    pub legs: Vec<RunLeg>,
}

impl Run {
    pub fn json(&self) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            (
                "creditTransferId",
                Json::str(self.credit_transfer_id.clone()),
            ),
            ("creditTxId", Json::str(self.credit_tx_id.clone())),
            ("creditAmount", Json::str(format_amount(self.credit_amount))),
            ("creditPostedAt", Json::str(self.credit_posted_at.iso())),
            (
                "skippedReason",
                self.skipped_reason.clone().map_or(Json::Null, Json::str),
            ),
            ("createdAt", Json::str(self.created_at.iso())),
            (
                "legs",
                Json::Array(
                    self.legs
                        .iter()
                        .map(|l| {
                            Json::obj([
                                ("position", Json::int(l.position)),
                                ("spaceId", Json::str(l.space_id.clone())),
                                ("amount", Json::str(format_amount(l.amount))),
                                ("status", Json::str(l.status.clone())),
                                (
                                    "ledgerTxId",
                                    l.ledger_tx_id.clone().map_or(Json::Null, Json::str),
                                ),
                                (
                                    "rejectionCode",
                                    l.rejection_code.clone().map_or(Json::Null, Json::str),
                                ),
                            ])
                        })
                        .collect(),
                ),
            ),
        ])
    }
}

fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

fn sorter_cols(t: &str) -> String {
    format!(
        "{t}id::text, {t}user_id, {t}asset_id, {t}status, {}, {}",
        ms(&format!("{t}created_at")),
        ms(&format!("{t}cancelled_at"))
    )
}

fn run_cols(t: &str) -> String {
    format!(
        "{t}id::text, {t}sorter_id::text, {t}credit_transfer_id, {t}credit_tx_id, {t}credit_amount::text, {}, \
         {t}skipped_reason, {}",
        ms(&format!("{t}credit_posted_at")),
        ms(&format!("{t}created_at"))
    )
}

fn run_leg_cols() -> String {
    format!(
        "run_id::text, position, space_id::text, amount::text, status, ledger_tx_id, rejection_code, {}",
        ms("settled_at")
    )
}

fn g<T: for<'a> postgres::types::FromSql<'a>>(r: &Row, i: usize) -> Result<T, Refusal> {
    r.try_get(i).map_err(|e| pg(&e))
}

fn amount_at(r: &Row, i: usize) -> Result<Amount, Refusal> {
    parse_amount(&g::<String>(r, i)?).map_err(Refusal::Other)
}

fn sorter_row(r: &Row) -> Result<IncomeSorter, Refusal> {
    Ok(IncomeSorter {
        id: g(r, 0)?,
        user_id: g(r, 1)?,
        asset_id: g(r, 2)?,
        status: g(r, 3)?,
        legs: Vec::new(),
        created_at: Instant(g(r, 4)?),
        cancelled_at: g::<Option<i64>>(r, 5)?.map(Instant),
    })
}

fn legs_of(c: &mut impl GenericClient, sorter_id: &str) -> Result<Vec<Leg>, Refusal> {
    let rows = c
        .query(
            "SELECT space_id::text, share_bp FROM bank.income_sorter_legs \
              WHERE sorter_id = $1::text::uuid ORDER BY position",
            &[&sorter_id],
        )
        .map_err(|e| pg(&e))?;
    rows.iter()
        .map(|r| {
            Ok(Leg {
                space_id: g(r, 0)?,
                share_bp: i64::from(g::<i32>(r, 1)?),
            })
        })
        .collect()
}

fn find_sorter(c: &mut impl GenericClient, id: &str) -> Result<Option<IncomeSorter>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.income_sorters WHERE id = $1::text::uuid",
                sorter_cols("")
            ),
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    let mut s = sorter_row(r)?;
    s.legs = legs_of(c, id)?;
    Ok(Some(s))
}

fn run_row(r: &Row) -> Result<Run, Refusal> {
    Ok(Run {
        id: g(r, 0)?,
        sorter_id: g(r, 1)?,
        credit_transfer_id: g(r, 2)?,
        credit_tx_id: g(r, 3)?,
        credit_amount: amount_at(r, 4)?,
        credit_posted_at: Instant(g(r, 5)?),
        skipped_reason: g(r, 6)?,
        created_at: Instant(g(r, 7)?),
        legs: Vec::new(),
    })
}

fn run_leg_row(r: &Row) -> Result<(String, RunLeg), Refusal> {
    Ok((
        g(r, 0)?,
        RunLeg {
            position: i64::from(g::<i16>(r, 1)?),
            space_id: g(r, 2)?,
            amount: amount_at(r, 3)?,
            status: g(r, 4)?,
            ledger_tx_id: g(r, 5)?,
            rejection_code: g(r, 6)?,
            settled_at: g::<Option<i64>>(r, 7)?.map(Instant),
        },
    ))
}

fn not_found(sorter_id: &str) -> Refusal {
    refuse(
        "bank.sorter_not_found",
        format!("Sorter {sorter_id} not found"),
    )
}

fn invalid(message: impl Into<String>) -> Refusal {
    refuse("bank.sorter_invalid", message)
}

pub struct Sorter<'a> {
    pub t: &'a transfers::Deps<'a>,
    pub min_credit: Option<&'a str>,
}

impl Sorter<'_> {
    pub fn minimum_credit(&self) -> Option<Amount> {
        parse_min_credit(self.min_credit)
    }

    fn min_credit(&self) -> Result<Amount, Refusal> {
        self.minimum_credit().ok_or_else(|| {
            refuse(
                "bank.sorter_terms_unset",
                "The bank has not published when incoming payments are sorted (bank.sorter_terms_unset)",
            )
        })
    }

    pub fn create(
        &self,
        user_id: &str,
        sorter_id: &str,
        asset_id: &str,
        legs: &[Leg],
    ) -> Result<IncomeSorter, Refusal> {
        self.min_credit()?;
        if legs.is_empty() || legs.len() > SORTER_MAX_LEGS {
            return Err(invalid(format!(
                "A sorter has 1 to {SORTER_MAX_LEGS} spaces"
            )));
        }
        for (i, leg) in legs.iter().enumerate() {
            if legs.iter().take(i).any(|l| l.space_id == leg.space_id) {
                return Err(invalid("Each space appears once in a sorter"));
            }
        }
        let mut total = 0;
        for leg in legs {
            if !(1..=FULL_BP).contains(&leg.share_bp) {
                return Err(invalid(
                    "Each share is a whole number of basis points from 1 to 10000",
                ));
            }
            total += leg.share_bp;
        }
        if total > FULL_BP {
            let cents = format!("{:02}", total % 100);
            let cents = cents.trim_end_matches('0');
            let percent = if cents.is_empty() {
                (total / 100).to_string()
            } else {
                format!("{}.{cents}", total / 100)
            };
            return Err(invalid(format!(
                "The shares total {percent}%, more than 100% (bank.sorter_invalid)"
            )));
        }
        for leg in legs {
            self.own_target_space(user_id, &leg.space_id, asset_id)?;
        }
        in_tx(self.t.store, |tx| {
            tx.execute(
                "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
                &[&user_id, &format!("sorter:{asset_id}")],
            )
            .map_err(|e| pg(&e))?;
            if let Some(existing) = find_sorter(tx, sorter_id)? {
                if existing.user_id != user_id
                    || existing.asset_id != asset_id
                    || existing.legs != legs
                {
                    return Err(refuse(
                        "bank.sorter_conflict",
                        format!("Sorter {sorter_id} already exists on different terms"),
                    ));
                }
                return Ok(existing);
            }
            let live = tx
                .query(
                    "SELECT id FROM bank.income_sorters WHERE user_id = $1 AND asset_id = $2 AND status = 'active'",
                    &[&user_id, &asset_id],
                )
                .map_err(|e| pg(&e))?;
            if !live.is_empty() {
                return Err(refuse(
                    "bank.sorter_exists",
                    format!("This account already sorts {asset_id}; cancel that sorter first"),
                ));
            }
            tx.execute(
                "INSERT INTO bank.income_sorters (id, user_id, asset_id, status) VALUES ($1::text::uuid, $2, $3, 'active')",
                &[&sorter_id, &user_id, &asset_id],
            )
            .map_err(|e| pg(&e))?;
            for (position, leg) in legs.iter().enumerate() {
                let position = i16::try_from(position).unwrap_or(i16::MAX);
                let share = i32::try_from(leg.share_bp).unwrap_or(i32::MAX);
                tx.execute(
                    "INSERT INTO bank.income_sorter_legs (sorter_id, position, space_id, share_bp) \
                     VALUES ($1::text::uuid, $2, $3::text::uuid, $4)",
                    &[&sorter_id, &position, &leg.space_id, &share],
                )
                .map_err(|e| pg(&e))?;
            }
            find_sorter(tx, sorter_id)?
                .ok_or_else(|| Refusal::Other(format!("sorter {sorter_id} not written")))
        })
    }

    pub fn cancel(&self, user_id: &str, sorter_id: &str) -> Result<IncomeSorter, Refusal> {
        let sorter = self.own(user_id, sorter_id)?;
        if sorter.status == "cancelled" {
            return Ok(sorter);
        }
        with(self.t.store, |c| {
            c.execute(
                &format!(
                    "UPDATE bank.income_sorters SET status = 'cancelled', cancelled_at = {} \
                      WHERE id = $1::text::uuid AND status = 'active'",
                    at("$2")
                ),
                &[&sorter_id, &self.t.now.0],
            )
            .map_err(|e| pg(&e))
        })?;
        self.own(user_id, sorter_id)
    }

    pub fn list(&self, user_id: &str) -> Result<Vec<Json>, Refusal> {
        with(self.t.store, |c| {
            let rows = c
                .query(
                    &format!(
                        "SELECT {} FROM bank.income_sorters WHERE user_id = $1 AND status = 'active' ORDER BY asset_id",
                        sorter_cols("")
                    ),
                    &[&user_id],
                )
                .map_err(|e| pg(&e))?;
            let mut out = Vec::new();
            for r in &rows {
                let mut s = sorter_row(r)?;
                let legs = c
                    .query(
                        "SELECT l.space_id::text, l.share_bp, sp.name, sp.archived_at IS NOT NULL \
                           FROM bank.income_sorter_legs l JOIN bank.spaces sp ON sp.id = l.space_id \
                          WHERE l.sorter_id = $1::text::uuid ORDER BY l.position",
                        &[&s.id],
                    )
                    .map_err(|e| pg(&e))?;
                let mut named = Vec::new();
                for l in &legs {
                    s.legs.push(Leg {
                        space_id: g(l, 0)?,
                        share_bp: i64::from(g::<i32>(l, 1)?),
                    });
                    named.push((g::<String>(l, 2)?, g::<bool>(l, 3)?));
                }
                let view = s.view(|leg| {
                    let (name, archived) = s
                        .legs
                        .iter()
                        .position(|x| x == leg)
                        .and_then(|i| named.get(i))
                        .cloned()
                        .unwrap_or_default();
                    Json::obj([
                        ("spaceId", Json::str(leg.space_id.clone())),
                        ("shareBp", Json::int(leg.share_bp)),
                        ("spaceName", Json::str(name)),
                        ("archived", Json::Bool(archived)),
                    ])
                });
                out.push(view);
            }
            Ok(out)
        })
    }

    pub fn runs(&self, user_id: &str, sorter_id: &str, limit: i64) -> Result<Vec<Run>, Refusal> {
        self.own(user_id, sorter_id)?;
        let rows = with(self.t.store, |c| {
            let rows = c
                .query(
                    &format!(
                        "SELECT {} FROM bank.income_sorter_runs WHERE sorter_id = $1::text::uuid \
                          ORDER BY created_at DESC, id LIMIT $2",
                        run_cols("")
                    ),
                    &[&sorter_id, &limit],
                )
                .map_err(|e| pg(&e))?;
            rows.iter().map(run_row).collect::<Result<Vec<_>, _>>()
        })?;
        self.with_legs(rows)
    }

    fn legs_of_runs(&self, ids: &[String]) -> Result<Vec<(String, RunLeg)>, Refusal> {
        with(self.t.store, |c| {
            let rows = c
                .query(
                    &format!(
                        "SELECT {} FROM bank.income_sorter_run_legs \
                          WHERE run_id = ANY($1::text[]::uuid[]) ORDER BY position",
                        run_leg_cols()
                    ),
                    &[&ids],
                )
                .map_err(|e| pg(&e))?;
            rows.iter().map(run_leg_row).collect()
        })
    }

    fn with_legs(&self, mut runs: Vec<Run>) -> Result<Vec<Run>, Refusal> {
        if runs.is_empty() {
            return Ok(runs);
        }
        let ids: Vec<String> = runs.iter().map(|r| r.id.clone()).collect();
        let legs = self.legs_of_runs(&ids)?;
        for run in &mut runs {
            run.legs = legs
                .iter()
                .filter(|(id, _)| *id == run.id)
                .map(|(_, l)| l.clone())
                .collect();
        }
        Ok(runs)
    }

    fn own(&self, user_id: &str, sorter_id: &str) -> Result<IncomeSorter, Refusal> {
        match with(self.t.store, |c| find_sorter(c, sorter_id))? {
            Some(s) if s.user_id == user_id => Ok(s),
            _ => Err(not_found(sorter_id)),
        }
    }

    fn own_target_space(
        &self,
        user_id: &str,
        space_id: &str,
        asset_id: &str,
    ) -> Result<(), Refusal> {
        let s = with(self.t.store, |c| space::get(c, space_id))?;
        if s.user_id != user_id {
            return Err(space::not_found(space_id));
        }
        if s.kind != "named" {
            return Err(invalid(
                "What is not sorted stays in the account, so the account itself is not a sorter space",
            ));
        }
        if s.archived_at.is_some() {
            return Err(space::archived(&s.name));
        }
        if s.asset_id != asset_id {
            return Err(refuse(
                "bank.asset_mismatch",
                format!(
                    "Sorter asset {asset_id} does not match space asset {}",
                    s.asset_id
                ),
            ));
        }
        Ok(())
    }
}

fn sorter_of<'a>(d: &'a Deps<'a>) -> Sorter<'a> {
    Sorter {
        t: d.t,
        min_credit: d.w.sorter.min_credit.as_deref(),
    }
}

fn int(v: &Value) -> i64 {
    v.as_whole().unwrap_or(0)
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let call = ctx.call.path.strip_prefix("sorter.")?;
    if !matches!(call, "list" | "runs" | "create" | "cancel") {
        return None;
    }
    let Some(principal) = ctx.principal else {
        return Some(Err(Refusal::Other("no principal".to_owned())));
    };
    let user = principal.user_id.as_str();
    let input = &ctx.input;
    let sorter = sorter_of(d);
    let text = |k: &str| input.get(k).as_str().unwrap_or_default().to_owned();
    Some(match call {
        "list" => (|| {
            let terms = match sorter.minimum_credit() {
                None => Json::obj([
                    ("state", Json::str("not_set")),
                    ("code", Json::str("bank.sorter_terms_unset")),
                ]),
                Some(min) => Json::obj([
                    ("state", Json::str("set")),
                    ("minCredit", Json::str(format_amount(min))),
                ]),
            };
            Ok(Json::obj([
                ("terms", terms),
                ("sorters", Json::Array(sorter.list(user)?)),
            ]))
        })(),
        "runs" => sorter
            .runs(user, &text("sorterId"), int(input.get("limit")))
            .map(|runs| Json::Array(runs.iter().map(Run::json).collect())),
        "create" => (|| {
            crate::spaces::router::offers(d.t.partner, user, "pots")?;
            let legs: Vec<Leg> = input
                .get("legs")
                .as_array()
                .unwrap_or_default()
                .iter()
                .map(|l| Leg {
                    space_id: l.get("spaceId").as_str().unwrap_or_default().to_owned(),
                    share_bp: int(l.get("shareBp")),
                })
                .collect();
            let asset = text("assetId");
            sorter
                .create(user, &text("sorterId"), &asset, &legs)
                .map(|s| s.json())
        })(),
        _ => (|| {
            crate::spaces::router::offers(d.t.partner, user, "pots")?;
            sorter.cancel(user, &text("sorterId")).map(|s| s.json())
        })(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_owner_minimum_is_a_non_negative_decimal_or_nothing() {
        assert_eq!(parse_min_credit(None), None);
        assert_eq!(parse_min_credit(Some("  ")), None);
        assert_eq!(parse_min_credit(Some("-1")), None);
        assert_eq!(parse_min_credit(Some("1.")), None);
        assert_eq!(parse_min_credit(Some(" 1 ")), parse_amount("1").ok());
        assert_eq!(parse_min_credit(Some("0.5")), parse_amount("0.5").ok());
    }
}
