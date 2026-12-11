use postgres::{GenericClient, Row};
use service_kit::money::{Amount, format_amount, js_trim, parse_amount};
use service_kit::time::Instant;

use super::risk::{LiquidationPolicy, assert_policy_coherent};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::pg;

pub fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

fn get<'a, T: postgres::types::FromSql<'a>>(r: &'a Row, i: usize) -> Result<T, Refusal> {
    r.try_get(i).map_err(|e| pg(&e))
}

fn amount_at(r: &Row, i: usize) -> Result<Amount, Refusal> {
    parse_amount(&get::<String>(r, i)?).map_err(Refusal::Other)
}

fn opt_amount_at(r: &Row, i: usize) -> Result<Option<Amount>, Refusal> {
    get::<Option<String>>(r, i)?
        .map(|s| parse_amount(&s).map_err(Refusal::Other))
        .transpose()
}

fn opt_time_at(r: &Row, i: usize) -> Result<Option<Instant>, Refusal> {
    Ok(get::<Option<i64>>(r, i)?.map(Instant))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub debt_asset_id: String,
    pub collateral_asset_id: String,
    pub quote_asset_id: String,
    pub apr_bps: i64,
    pub max_ltv_bps: i64,
    pub min_principal: Amount,
    pub policy: LiquidationPolicy,
    pub status: String,
}

pub const PRODUCT_COLS: &str = "id::text, name, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps::int8, \
     max_ltv_bps::int8, margin_call_ltv_bps::int8, liquidation_ltv_bps::int8, insolvency_ltv_bps::int8, \
     target_ltv_bps::int8, penalty_bps::int8, max_tranche_bps::int8, grace_seconds::int8, min_principal::text, \
     status::text";

pub fn params_invalid(why: &str) -> Refusal {
    refuse(
        "bank.loan_params_invalid",
        format!("Loan product terms are invalid: {why}"),
    )
}

impl Product {
    pub fn from_row(r: &Row) -> Result<Product, Refusal> {
        let floor: Option<String> = get(r, 14)?;
        let Some(floor) = floor.filter(|f| !js_trim(f).is_empty()) else {
            return Err(params_invalid("minPrincipal is blank"));
        };
        Ok(Product {
            id: get(r, 0)?,
            name: get(r, 1)?,
            debt_asset_id: get(r, 2)?,
            collateral_asset_id: get(r, 3)?,
            quote_asset_id: get(r, 4)?,
            apr_bps: get(r, 5)?,
            max_ltv_bps: get(r, 6)?,
            min_principal: parse_amount(&floor).map_err(Refusal::Other)?,
            policy: LiquidationPolicy {
                margin_call_ltv_bps: get(r, 7)?,
                liquidation_ltv_bps: get(r, 8)?,
                insolvency_ltv_bps: get(r, 9)?,
                target_ltv_bps: get(r, 10)?,
                penalty_bps: get(r, 11)?,
                max_tranche_bps: get(r, 12)?,
                grace_seconds: get(r, 13)?,
            },
            status: get(r, 15)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Loan {
    pub id: String,
    pub product_id: String,
    pub user_id: String,
    pub debt_asset_id: String,
    pub collateral_asset_id: String,
    pub quote_asset_id: String,
    pub apr_bps: i64,
    pub principal: Amount,
    pub opening_collateral: Option<Amount>,
    pub status: String,
    pub draw_ledger_tx_id: Option<String>,
    pub opened_at: Instant,
    pub margin_called_at: Option<Instant>,
    pub last_mark_price: Option<Amount>,
    pub closed_at: Option<Instant>,
}

pub fn loan_cols(l: &str) -> String {
    format!(
        "{l}id::text, {l}product_id::text, {l}user_id::text, {l}debt_asset_id, {l}collateral_asset_id, \
         {l}quote_asset_id, {l}apr_bps::int8, {l}principal::text, {l}opening_collateral::text, {l}status::text, \
         {l}draw_ledger_tx_id, {}, {}, {l}last_mark_price::text, {}",
        ms(&format!("{l}opened_at")),
        ms(&format!("{l}margin_called_at")),
        ms(&format!("{l}closed_at")),
    )
}

pub const LOAN_COL_COUNT: usize = 15;

pub fn open_loans(c: &mut impl GenericClient, batch: i64) -> Result<Vec<Loan>, Refusal> {
    let mut out: Vec<Loan> = Vec::new();
    loop {
        let after = out.last().map(|l| l.id.clone());
        let page = c
            .query(
                &format!(
                    "SELECT {} FROM bank.loans
                      WHERE status IN ('active', 'margin_call', 'liquidating')
                        AND ($2::text IS NULL
                          OR (opened_at, id) > (SELECT opened_at, id FROM bank.loans WHERE id = $2::text::uuid))
                      ORDER BY opened_at ASC, id ASC LIMIT $1",
                    loan_cols("")
                ),
                &[&batch, &after],
            )
            .map_err(|e| pg(&e))?
            .iter()
            .map(Loan::from_row)
            .collect::<Result<Vec<_>, _>>()?;
        let full = i64::try_from(page.len()).unwrap_or(i64::MAX) >= batch;
        out.extend(page);
        if !full {
            return Ok(out);
        }
    }
}

impl Loan {
    pub fn from_row(r: &Row) -> Result<Loan, Refusal> {
        Ok(Loan {
            id: get(r, 0)?,
            product_id: get(r, 1)?,
            user_id: get(r, 2)?,
            debt_asset_id: get(r, 3)?,
            collateral_asset_id: get(r, 4)?,
            quote_asset_id: get(r, 5)?,
            apr_bps: get(r, 6)?,
            principal: amount_at(r, 7)?,
            opening_collateral: opt_amount_at(r, 8)?,
            status: get(r, 9)?,
            draw_ledger_tx_id: get(r, 10)?,
            opened_at: Instant(get(r, 11)?),
            margin_called_at: opt_time_at(r, 12)?,
            last_mark_price: opt_amount_at(r, 13)?,
            closed_at: opt_time_at(r, 14)?,
        })
    }

    pub fn closed(&self) -> bool {
        self.status == "repaid" || self.status == "liquidated"
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Debt {
    pub principal: Amount,
    pub interest: Amount,
    pub total: Amount,
}

pub fn loan_not_found(id: &str) -> Refusal {
    refuse("bank.loan_not_found", format!("No loan {id}"))
}

pub fn loan(c: &mut impl GenericClient, id: &str) -> Result<Loan, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.loans WHERE id = $1::text::uuid",
                loan_cols("")
            ),
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(Loan::from_row)
        .unwrap_or_else(|| Err(loan_not_found(id)))
}

pub fn product(c: &mut impl GenericClient, id: &str) -> Result<Product, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {PRODUCT_COLS} FROM bank.loan_products WHERE id = $1::text::uuid"),
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(Product::from_row).unwrap_or_else(|| {
        Err(refuse(
            "bank.loan_product_not_found",
            format!("No loan product {id}"),
        ))
    })
}

pub fn debt_sql(id: &str) -> String {
    format!(
        "WITH drawn AS (
               SELECT principal FROM bank.loans WHERE id = {id}
             ),
             accrued AS (
               SELECT COALESCE(SUM(interest_amount), 0) AS v
                 FROM bank.loan_interest_accruals WHERE loan_id = {id}
             ),
             adjusted AS (
               SELECT COALESCE(SUM(amount), 0) AS v
                 FROM bank.loan_adjustments WHERE loan_id = {id} AND kind = 'interest_correction'
             ),
             repaid AS (
               SELECT COALESCE(SUM(principal_amount), 0) AS p, COALESCE(SUM(interest_amount), 0) AS i
                 FROM bank.loan_repayments WHERE loan_id = {id} AND status = 'settled'
             ),
             seized AS (
               SELECT COALESCE(SUM(principal_repaid), 0) AS p, COALESCE(SUM(interest_repaid), 0) AS i,
                      COALESCE(SUM(
                        CASE
                          WHEN shortfall > 0 AND bad_debt_ledger_tx_id IS NOT NULL THEN shortfall
                          ELSE 0
                        END
                      ), 0) AS s
                 FROM bank.loan_liquidations WHERE loan_id = {id} AND status = 'settled'
             )
             SELECT
               GREATEST((SELECT principal FROM drawn) - repaid.p - seized.p - seized.s, 0) AS principal,
               GREATEST(accrued.v + adjusted.v - repaid.i - seized.i, 0) AS interest
               FROM accrued, adjusted, repaid, seized"
    )
}

pub fn outstanding(c: &mut impl GenericClient, loan_id: &str) -> Result<Debt, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT principal::text, interest::text FROM ({}) d",
                debt_sql("$1::text::uuid")
            ),
            &[&loan_id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Err(loan_not_found(loan_id));
    };
    let principal = parse_amount(&get::<Option<String>>(r, 0)?.unwrap_or_else(|| "0".to_owned()))
        .map_err(Refusal::Other)?;
    let interest = amount_at(r, 1)?;
    Ok(Debt {
        principal,
        interest,
        total: principal + interest,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewProduct {
    pub name: String,
    pub debt_asset_id: String,
    pub collateral_asset_id: String,
    pub quote_asset_id: String,
    pub apr_bps: i64,
    pub max_ltv_bps: i64,
    pub min_principal: Option<Amount>,
    pub policy: LiquidationPolicy,
}

const PRODUCT_INSERT_COLS: &str = "name, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps, max_ltv_bps, \
     margin_call_ltv_bps, liquidation_ltv_bps, insolvency_ltv_bps, target_ltv_bps, penalty_bps, max_tranche_bps, \
     grace_seconds, min_principal";

fn product_params(p: &NewProduct) -> Result<[i32; 9], Refusal> {
    let int4 = |name: &str, v: i64| {
        i32::try_from(v)
            .map_err(|_| params_invalid(&format!("{name} {v} does not fit an int4 column")))
    };
    Ok([
        int4("aprBps", p.apr_bps)?,
        int4("maxLtvBps", p.max_ltv_bps)?,
        int4("marginCallLtvBps", p.policy.margin_call_ltv_bps)?,
        int4("liquidationLtvBps", p.policy.liquidation_ltv_bps)?,
        int4("insolvencyLtvBps", p.policy.insolvency_ltv_bps)?,
        int4("targetLtvBps", p.policy.target_ltv_bps)?,
        int4("penaltyBps", p.policy.penalty_bps)?,
        int4("maxTrancheBps", p.policy.max_tranche_bps)?,
        int4("graceSeconds", p.policy.grace_seconds)?,
    ])
}

pub fn create_product(c: &mut impl GenericClient, p: &NewProduct) -> Result<Product, Refusal> {
    assert_policy_coherent(&p.policy, p.max_ltv_bps)
        .map_err(|e| refuse("bank.policy_incoherent", e.message))?;
    if p.debt_asset_id == p.collateral_asset_id {
        return Err(refuse(
            "bank.policy_incoherent",
            format!(
                "A collateralised loan borrows one asset against another; both are {}",
                p.debt_asset_id
            ),
        ));
    }
    let Some(floor) = p.min_principal else {
        return Err(params_invalid("minPrincipal is blank"));
    };
    let n = product_params(p)?;
    let rows = c
        .query(
            &format!(
                "INSERT INTO bank.loan_products ({PRODUCT_INSERT_COLS}) VALUES \
                 ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::text::numeric) RETURNING {PRODUCT_COLS}"
            ),
            &[
                &p.name,
                &p.debt_asset_id,
                &p.collateral_asset_id,
                &p.quote_asset_id,
                &n[0],
                &n[1],
                &n[2],
                &n[3],
                &n[4],
                &n[5],
                &n[6],
                &n[7],
                &n[8],
                &format_amount(floor),
            ],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(Product::from_row)
        .unwrap_or_else(|| Err(Refusal::Other("insert returned no product".to_owned())))
}

pub fn assert_loan_params(p: &NewProduct) -> Result<(), Refusal> {
    if js_trim(&p.name).is_empty() {
        return Err(params_invalid("name is blank"));
    }
    if p.debt_asset_id == p.collateral_asset_id {
        return Err(params_invalid("debt and collateral are the same asset"));
    }
    if p.apr_bps < 0 || p.apr_bps > 10_000 {
        return Err(params_invalid("aprBps must be within 0..10000"));
    }
    if p.max_ltv_bps <= 0 {
        return Err(params_invalid("maxLtvBps must be positive"));
    }
    if p.policy.target_ltv_bps <= 0 {
        return Err(params_invalid("targetLtvBps must be positive"));
    }
    if p.policy.penalty_bps < 0 || p.policy.penalty_bps >= 10_000 {
        return Err(params_invalid("penaltyBps must be within 0..9999"));
    }
    if p.policy.insolvency_ltv_bps > 10_000 {
        return Err(params_invalid("insolvencyLtvBps cannot exceed 10000"));
    }
    let Some(floor) = p.min_principal else {
        return Err(params_invalid("minPrincipal is blank"));
    };
    if floor < Amount::ZERO {
        return Err(params_invalid("minPrincipal cannot be negative"));
    }
    assert_policy_coherent(&p.policy, p.max_ltv_bps).map_err(|e| params_invalid(&e.message))
}

pub fn create_product_once(
    c: &mut impl GenericClient,
    product_id: &str,
    p: &NewProduct,
) -> Result<(Product, bool), Refusal> {
    assert_loan_params(p)?;
    let floor = p.min_principal.unwrap_or_default();
    let n = product_params(p)?;
    let rows = c
        .query(
            &format!(
                "INSERT INTO bank.loan_products (id, {PRODUCT_INSERT_COLS}) VALUES \
                 ($1::text::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::text::numeric) \
                 ON CONFLICT (id) DO NOTHING RETURNING {PRODUCT_COLS}"
            ),
            &[
                &product_id,
                &p.name,
                &p.debt_asset_id,
                &p.collateral_asset_id,
                &p.quote_asset_id,
                &n[0],
                &n[1],
                &n[2],
                &n[3],
                &n[4],
                &n[5],
                &n[6],
                &n[7],
                &n[8],
                &format_amount(floor),
            ],
        )
        .map_err(|e| pg(&e))?;
    if let Some(r) = rows.first() {
        return Ok((Product::from_row(r)?, false));
    }
    let stored = product(c, product_id)?;
    let same = stored.name == p.name
        && stored.debt_asset_id == p.debt_asset_id
        && stored.collateral_asset_id == p.collateral_asset_id
        && stored.quote_asset_id == p.quote_asset_id
        && stored.apr_bps == p.apr_bps
        && stored.max_ltv_bps == p.max_ltv_bps
        && stored.min_principal == floor
        && stored.policy == p.policy;
    if !same {
        return Err(refuse(
            "bank.loan_product_conflict",
            format!(
                "Loan product {product_id} already exists with different terms; use a new product id"
            ),
        ));
    }
    Ok((stored, true))
}

pub fn list_products(
    c: &mut impl GenericClient,
    asset_id: Option<&str>,
    limit: Option<f64>,
) -> Result<Vec<Product>, Refusal> {
    let page = crate::spaces::space::owner_list_limit(
        limit,
        "bank.loan_products_list_limit_unset",
        "loans.products",
    )?;
    let rows = match asset_id.filter(|a| !a.is_empty()) {
        Some(a) => c.query(
            &format!(
                "SELECT {PRODUCT_COLS} FROM bank.loan_products \
                  WHERE status = 'open' AND (debt_asset_id = $1 OR collateral_asset_id = $1) \
                  ORDER BY name ASC LIMIT $2"
            ),
            &[&a, &page],
        ),
        None => c.query(
            &format!(
                "SELECT {PRODUCT_COLS} FROM bank.loan_products WHERE status = 'open' ORDER BY name ASC LIMIT $1"
            ),
            &[&page],
        ),
    }
    .map_err(|e| pg(&e))?;
    rows.iter().map(Product::from_row).collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateChange {
    pub product_id: String,
    pub from_apr_bps: i64,
    pub apr_bps: i64,
    pub reason: String,
}

pub fn check_rate_change(c: &mut impl GenericClient, ch: &RateChange) -> Result<(), Refusal> {
    check_rate_terms(ch)?;
    let p = product(c, &ch.product_id)?;
    if p.apr_bps != ch.from_apr_bps {
        return Err(refuse(
            "bank.loan_rate_moved",
            format!(
                "The product charges {} bps, not the {} bps this change replaces: read it again",
                p.apr_bps, ch.from_apr_bps
            ),
        ));
    }
    Ok(())
}

pub fn check_rate_terms(ch: &RateChange) -> Result<(), Refusal> {
    if ch.apr_bps < 0 || ch.apr_bps > 10_000 {
        return Err(params_invalid("aprBps must be within 0..10000"));
    }
    let reason = js_trim(&ch.reason);
    let n = reason.encode_utf16().count();
    if !(3..=300).contains(&n) {
        return Err(refuse(
            "bank.loan_params_invalid",
            "A rate change needs a reason of 3 to 300 characters",
        ));
    }
    if ch.apr_bps == ch.from_apr_bps {
        return Err(refuse(
            "bank.loan_params_invalid",
            format!("The change keeps the rate at {} bps", ch.apr_bps),
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateChanged {
    pub product_id: String,
    pub apr_bps: i64,
    pub previous_apr_bps: i64,
    pub approved_by: String,
}

pub fn rate_change_by_approval(
    c: &mut impl GenericClient,
    approval_id: &str,
    ch: &RateChange,
) -> Result<Option<RateChanged>, Refusal> {
    let rows = c
        .query(
            "SELECT product_id::text, apr_bps::int8, previous_apr_bps::int8, reason, approved_by \
               FROM bank.loan_product_rate_changes WHERE approval_id = $1",
            &[&approval_id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    let product_id: String = get(r, 0)?;
    let apr: i64 = get(r, 1)?;
    let previous: i64 = get(r, 2)?;
    let reason: String = get(r, 3)?;
    if product_id != ch.product_id
        || apr != ch.apr_bps
        || previous != ch.from_apr_bps
        || reason != js_trim(&ch.reason)
    {
        return Err(refuse(
            "bank.loan_rate_approval_reused",
            format!("Approval {approval_id} already made another rate change"),
        ));
    }
    Ok(Some(RateChanged {
        product_id,
        apr_bps: apr,
        previous_apr_bps: previous,
        approved_by: get(r, 4)?,
    }))
}

pub fn set_product_rate(
    c: &mut impl GenericClient,
    ch: &RateChange,
    approval_id: &str,
    approved_by: &str,
) -> Result<(Product, i64), Refusal> {
    check_rate_change(c, ch)?;
    if js_trim(approval_id).is_empty() {
        return Err(refuse(
            "bank.loan_params_invalid",
            "A rate change needs its approval id",
        ));
    }
    let int4 = |v: i64| {
        i32::try_from(v).map_err(|_| Refusal::Other(format!("{v} does not fit an int4 column")))
    };
    let (to, from) = (int4(ch.apr_bps)?, int4(ch.from_apr_bps)?);
    let rows = c
        .query(
            &format!(
                "WITH prev AS (
                   SELECT id, apr_bps FROM bank.loan_products WHERE id = $1::text::uuid FOR UPDATE
                 ), changed AS (
                   UPDATE bank.loan_products p SET apr_bps = $2
                     FROM prev WHERE p.id = prev.id AND prev.apr_bps = $3
                   RETURNING p.*, prev.apr_bps AS previous_apr_bps
                 ), recorded AS (
                   INSERT INTO bank.loan_product_rate_changes (product_id, apr_bps, previous_apr_bps, reason, approval_id, approved_by)
                   SELECT id, apr_bps, previous_apr_bps, $4, $5, $6 FROM changed
                   RETURNING id
                 )
                 SELECT {PRODUCT_COLS}, changed.previous_apr_bps::int8, (SELECT count(*) FROM recorded)::int8 FROM changed"
            ),
            &[
                &ch.product_id,
                &to,
                &from,
                &js_trim(&ch.reason),
                &approval_id,
                &approved_by,
            ],
        )
        .map_err(|e| pg(&e))?;
    let moved = || {
        refuse(
            "bank.loan_rate_moved",
            "The product's rate moved before this change was made: read it again",
        )
    };
    let Some(r) = rows.first() else {
        return Err(moved());
    };
    if get::<i64>(r, 17)? != 1 {
        return Err(moved());
    }
    Ok((Product::from_row(r)?, get(r, 16)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::loans::risk::DEFAULT_LIQUIDATION_POLICY;

    fn product(grace_seconds: i64) -> NewProduct {
        NewProduct {
            name: "p".into(),
            debt_asset_id: "USDC".into(),
            collateral_asset_id: "BTC".into(),
            quote_asset_id: "USDC".into(),
            apr_bps: 800,
            max_ltv_bps: 5_000,
            min_principal: None,
            policy: LiquidationPolicy {
                grace_seconds,
                ..DEFAULT_LIQUIDATION_POLICY
            },
        }
    }

    #[test]
    fn a_term_past_int4_is_refused_not_wrapped() {
        let n = product_params(&product(3_600)).unwrap();
        assert_eq!(n[8], 3_600);
        let past = i64::from(i32::MAX) + 1;
        let refused = format!("{:?}", product_params(&product(past)).unwrap_err());
        assert!(
            refused.contains("bank.loan_params_invalid") && refused.contains("graceSeconds"),
            "{refused}"
        );
    }
}
