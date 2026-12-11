use std::collections::BTreeMap;
use std::fmt;

use service_kit::money::{
    Amount, Rounding, mul_div, mul_ratio, mul_rounded, parse_amount, ratio_of,
};
use service_kit::time::Instant;

pub const BPS: i64 = 10_000;

pub const DAYS_PER_YEAR: i64 = 365;

pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

const SCALE: Amount = Amount::whole(1);
const DAY_MS: i64 = 86_400_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RiskError {
    pub message: String,
    pub code: String,
}

impl RiskError {
    pub fn new(message: impl Into<String>, code: impl Into<String>) -> RiskError {
        RiskError {
            message: message.into(),
            code: code.into(),
        }
    }

    pub(crate) fn money(message: impl Into<String>) -> RiskError {
        RiskError::new(message, "MoneyError")
    }
}

impl fmt::Display for RiskError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for RiskError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Round {
    Floor,
    Ceil,
}

impl Round {
    pub fn kit(self) -> Rounding {
        match self {
            Round::Floor => Rounding::Floor,
            Round::Ceil => Rounding::Ceil,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    pub asset_id: String,
    pub price: Amount,
    pub as_of: Instant,
}

impl AsRef<Mark> for Mark {
    fn as_ref(&self) -> &Mark {
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holding {
    pub asset_id: String,
    pub quantity: Amount,
}

pub(crate) fn mul_bps(amount: Amount, bps: i64, rounding: Rounding) -> Result<Amount, RiskError> {
    if bps < 0 {
        return Err(RiskError::money(format!(
            "bps must be a non-negative integer, got {bps}"
        )));
    }
    Ok(mul_ratio(
        amount,
        i128::from(bps),
        i128::from(BPS),
        rounding,
    ))
}

pub(crate) fn div(a: Amount, b: Amount, rounding: Rounding) -> Result<Amount, RiskError> {
    if b == Amount::ZERO {
        return Err(RiskError::money("Division by zero"));
    }
    Ok(mul_div(a, SCALE, b, rounding))
}

pub fn value_at<M: AsRef<Mark>>(
    holdings: &[Holding],
    marks: &BTreeMap<String, M>,
    rounding: Round,
) -> Result<Amount, RiskError> {
    let mut total: Amount = Amount::ZERO;
    for h in holdings {
        let Some(mark) = marks.get(&h.asset_id) else {
            return Err(RiskError::new(
                format!(
                    "No mark for {} — cannot value a position with a missing price",
                    h.asset_id
                ),
                "bank.mark_missing",
            ));
        };
        total = total.saturating_add(mul_rounded(h.quantity, mark.as_ref().price, rounding.kit()));
    }
    Ok(total)
}

pub fn ltv_bps(debt_value: Amount, collateral_value: Amount) -> Result<i64, RiskError> {
    if debt_value < Amount::ZERO {
        return Err(RiskError::new(
            "Debt value cannot be negative",
            "bank.risk_invalid",
        ));
    }
    if collateral_value < Amount::ZERO {
        return Err(RiskError::new(
            "Collateral value cannot be negative",
            "bank.risk_invalid",
        ));
    }
    if debt_value == Amount::ZERO {
        return Ok(0);
    }
    if collateral_value == Amount::ZERO {
        return Ok(MAX_SAFE_INTEGER);
    }
    let bps = ratio_of(
        debt_value,
        collateral_value,
        i128::from(BPS),
        Rounding::Ceil,
    );
    Ok(i64::try_from(bps)
        .unwrap_or(MAX_SAFE_INTEGER)
        .min(MAX_SAFE_INTEGER))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoanExposure {
    pub loan_id: String,
    pub debt_asset_id: String,
    pub debt: Amount,
    pub collateral_asset_id: String,
    pub collateral: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoanMark {
    pub loan_id: String,
    pub debt_value: Amount,
    pub collateral_value: Amount,
    pub ltv_bps: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortfolioMark {
    pub debt_value: Amount,
    pub collateral_value: Amount,
    pub portfolio_ltv_bps: i64,
    pub loans: Vec<LoanMark>,
}

pub fn mark_portfolio<M: AsRef<Mark>>(
    exposures: &[LoanExposure],
    marks: &BTreeMap<String, M>,
) -> Result<PortfolioMark, RiskError> {
    let mut loans = Vec::with_capacity(exposures.len());
    for e in exposures {
        let debt_value = value_at(
            &[Holding {
                asset_id: e.debt_asset_id.clone(),
                quantity: e.debt,
            }],
            marks,
            Round::Ceil,
        )?;
        let collateral_value = value_at(
            &[Holding {
                asset_id: e.collateral_asset_id.clone(),
                quantity: e.collateral,
            }],
            marks,
            Round::Floor,
        )?;
        loans.push(LoanMark {
            loan_id: e.loan_id.clone(),
            debt_value,
            collateral_value,
            ltv_bps: ltv_bps(debt_value, collateral_value)?,
        });
    }
    let debt_value = loans
        .iter()
        .fold(Amount::ZERO, |s: Amount, l| s.saturating_add(l.debt_value));
    let collateral_value = loans.iter().fold(Amount::ZERO, |s: Amount, l| {
        s.saturating_add(l.collateral_value)
    });
    Ok(PortfolioMark {
        debt_value,
        collateral_value,
        portfolio_ltv_bps: ltv_bps(debt_value, collateral_value)?,
        loans,
    })
}

pub fn daily_loan_interest(
    debt: Amount,
    apr_bps: i64,
    days_per_year: i64,
) -> Result<Amount, RiskError> {
    if debt <= Amount::ZERO {
        return Ok(Amount::ZERO);
    }
    if apr_bps < 0 {
        return Err(RiskError::new(
            format!("APR must be a non-negative integer in bps, got {apr_bps}"),
            "bank.risk_invalid",
        ));
    }
    if apr_bps == 0 {
        return Ok(Amount::ZERO);
    }
    let annual = mul_bps(debt, apr_bps, Rounding::Floor)?;
    let per_day = parse_amount(&days_per_year.to_string()).map_err(RiskError::money)?;
    div(annual, per_day, Rounding::Floor)
}

pub fn accrual_day(at: Instant) -> String {
    let iso = at.iso();
    iso.get(..10).unwrap_or(&iso).to_owned()
}

pub fn days_to_accrue(
    last_accrued: Option<&str>,
    opened_at: Instant,
    until: Instant,
    max_days: usize,
) -> Result<Vec<String>, RiskError> {
    let end = accrual_day(until);
    let start_from = last_accrued.map_or_else(|| accrual_day(opened_at), str::to_owned);
    let mut days = Vec::new();

    let Some(start) = service_kit::time::js_date(&format!("{start_from}T00:00:00.000Z")) else {
        return Err(RiskError::new("Invalid time value", "RangeError"));
    };
    let mut cursor = Instant(start.0.saturating_add(DAY_MS));

    while accrual_day(cursor) <= end {
        days.push(accrual_day(cursor));
        if days.len() > max_days {
            return Err(RiskError::new(
                format!(
                    "Loan has {}+ unaccrued days since {start_from} — refusing to compound that in one run; \
                     an operator needs to look at why accrual stopped",
                    days.len()
                ),
                "bank.accrual_backlog",
            ));
        }
        cursor = Instant(cursor.0.saturating_add(DAY_MS));
    }
    Ok(days)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LiquidationPolicy {
    pub margin_call_ltv_bps: i64,
    pub liquidation_ltv_bps: i64,
    pub insolvency_ltv_bps: i64,
    pub target_ltv_bps: i64,
    pub penalty_bps: i64,
    pub max_tranche_bps: i64,
    pub grace_seconds: i64,
}

pub const DEFAULT_LIQUIDATION_POLICY: LiquidationPolicy = LiquidationPolicy {
    margin_call_ltv_bps: 7_500,
    liquidation_ltv_bps: 8_500,
    insolvency_ltv_bps: 9_500,
    target_ltv_bps: 6_500,
    penalty_bps: 200,
    max_tranche_bps: 2_500,
    grace_seconds: 3_600,
};

pub fn assert_policy_coherent(
    policy: &LiquidationPolicy,
    max_ltv_bps: i64,
) -> Result<(), RiskError> {
    let ordered = max_ltv_bps < policy.margin_call_ltv_bps
        && policy.margin_call_ltv_bps < policy.liquidation_ltv_bps
        && policy.liquidation_ltv_bps <= policy.insolvency_ltv_bps;
    if !ordered {
        return Err(RiskError::new(
            format!(
                "Incoherent policy: need maxLtv ({max_ltv_bps}) < marginCall ({}) < liquidation ({}) <= insolvency ({})",
                policy.margin_call_ltv_bps, policy.liquidation_ltv_bps, policy.insolvency_ltv_bps
            ),
            "bank.policy_incoherent",
        ));
    }
    if policy.target_ltv_bps >= policy.margin_call_ltv_bps {
        return Err(RiskError::new(
            format!(
                "Liquidation target ({}) must be below the margin-call threshold ({}), \
                 or a liquidation leaves the loan still in margin call",
                policy.target_ltv_bps, policy.margin_call_ltv_bps
            ),
            "bank.policy_incoherent",
        ));
    }
    if policy.max_tranche_bps <= 0 || policy.max_tranche_bps > BPS {
        return Err(RiskError::new(
            format!(
                "maxTrancheBps must be in (0, {BPS}], got {}",
                policy.max_tranche_bps
            ),
            "bank.policy_incoherent",
        ));
    }
    if policy.grace_seconds < 0 {
        return Err(RiskError::new(
            "graceSeconds cannot be negative",
            "bank.policy_incoherent",
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LadderAction {
    None,
    MarginCall,
    Liquidate,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LadderRung {
    None {
        ltv_bps: i64,
    },
    MarginCall {
        ltv_bps: i64,
    },
    Liquidate {
        ltv_bps: i64,
        grace_waived: bool,
        collateral_to_sell: Amount,
        expected_proceeds: Amount,
        closes_position: bool,
    },
}

impl LadderRung {
    pub fn action(&self) -> LadderAction {
        match self {
            LadderRung::None { .. } => LadderAction::None,
            LadderRung::MarginCall { .. } => LadderAction::MarginCall,
            LadderRung::Liquidate { .. } => LadderAction::Liquidate,
        }
    }

    pub fn ltv_bps(&self) -> i64 {
        match self {
            LadderRung::None { ltv_bps }
            | LadderRung::MarginCall { ltv_bps }
            | LadderRung::Liquidate { ltv_bps, .. } => *ltv_bps,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LadderInput {
    pub debt: Amount,
    pub debt_mark: Mark,
    pub collateral: Amount,
    pub collateral_mark: Mark,
    pub policy: LiquidationPolicy,
    pub margin_called_at: Option<Instant>,
    pub now: Instant,
}

pub fn plan_liquidation(input: &LadderInput) -> Result<LadderRung, RiskError> {
    let policy = &input.policy;
    let (debt, collateral) = (input.debt, input.collateral);

    if input.collateral_mark.price <= Amount::ZERO || input.debt_mark.price <= Amount::ZERO {
        return Err(RiskError::new(
            format!(
                "Non-positive mark ({}={}, {}={}) — refusing to plan a liquidation against it",
                input.collateral_mark.asset_id,
                service_kit::money::format_amount(input.collateral_mark.price),
                input.debt_mark.asset_id,
                service_kit::money::format_amount(input.debt_mark.price)
            ),
            "bank.mark_invalid",
        ));
    }

    let debt_value = mul_rounded(debt, input.debt_mark.price, Rounding::Ceil);
    let collateral_value = mul_rounded(collateral, input.collateral_mark.price, Rounding::Floor);
    let ltv = ltv_bps(debt_value, collateral_value)?;

    if ltv < policy.margin_call_ltv_bps {
        return Ok(LadderRung::None { ltv_bps: ltv });
    }
    if ltv < policy.liquidation_ltv_bps {
        return Ok(LadderRung::MarginCall { ltv_bps: ltv });
    }

    let grace_waived = ltv >= policy.insolvency_ltv_bps;
    if !grace_waived {
        let Some(called_at) = input.margin_called_at else {
            return Ok(LadderRung::MarginCall { ltv_bps: ltv });
        };
        let grace_ends = called_at
            .0
            .saturating_add(policy.grace_seconds.saturating_mul(1_000));
        if input.now.0 < grace_ends {
            return Ok(LadderRung::MarginCall { ltv_bps: ltv });
        }
    }

    if collateral <= Amount::ZERO {
        return Ok(LadderRung::None { ltv_bps: ltv });
    }

    let target_scaled = parse_amount(&policy.target_ltv_bps.to_string())
        .map_err(RiskError::money)?
        / i128::from(BPS);
    let one = SCALE;

    let numerator =
        debt_value.saturating_sub(mul_rounded(collateral_value, target_scaled, Rounding::Ceil));
    let denominator = one - target_scaled;

    let mut value_to_retire = if numerator <= Amount::ZERO {
        Amount::ZERO
    } else {
        div(numerator, denominator, Rounding::Floor)?
    };
    if value_to_retire > collateral_value {
        value_to_retire = collateral_value;
    }

    let mut collateral_to_sell = div(
        value_to_retire,
        input.collateral_mark.price,
        Rounding::Floor,
    )?;
    let tranche_cap = mul_bps(collateral, policy.max_tranche_bps, Rounding::Floor)?;
    if collateral_to_sell > tranche_cap {
        collateral_to_sell = tranche_cap;
    }
    if collateral_to_sell > collateral {
        collateral_to_sell = collateral;
    }

    if collateral_to_sell <= Amount::ZERO {
        return Ok(LadderRung::MarginCall { ltv_bps: ltv });
    }

    Ok(LadderRung::Liquidate {
        ltv_bps: ltv,
        grace_waived,
        collateral_to_sell,
        expected_proceeds: mul_rounded(
            collateral_to_sell,
            input.collateral_mark.price,
            Rounding::Floor,
        ),
        closes_position: collateral_to_sell >= collateral,
    })
}

pub fn is_margin_call_cured(
    ladder_action: LadderAction,
    debt: Amount,
    collateral: Amount,
    margin_called_at: Option<Instant>,
) -> bool {
    if ladder_action != LadderAction::None {
        return false;
    }
    if margin_called_at.is_none() {
        return false;
    }
    if debt > Amount::ZERO && collateral <= Amount::ZERO {
        return false;
    }
    true
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProceedsSplit {
    pub principal_repaid: Amount,
    pub interest_repaid: Amount,
    pub penalty: Amount,
    pub surplus_to_borrower: Amount,
    pub shortfall: Amount,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProceedsInput {
    pub proceeds: Amount,
    pub interest_owed: Amount,
    pub principal_owed: Amount,
    pub penalty_bps: i64,
    pub closes_position: bool,
}

pub fn split_proceeds(input: &ProceedsInput) -> Result<ProceedsSplit, RiskError> {
    if input.proceeds <= Amount::ZERO {
        return Err(RiskError::new(
            "Cannot split zero proceeds",
            "bank.risk_invalid",
        ));
    }
    let owed = input.interest_owed.saturating_add(input.principal_owed);

    let wanted = mul_bps(input.proceeds, input.penalty_bps, Rounding::Floor)?;
    let headroom = if input.proceeds > owed {
        input.proceeds - owed
    } else {
        Amount::ZERO
    };
    let penalty = wanted.min(headroom);

    let mut left = input.proceeds - penalty;
    let interest_repaid = left.min(input.interest_owed);
    left -= interest_repaid;
    let principal_repaid = left.min(input.principal_owed);
    left -= principal_repaid;
    let shortfall = input.principal_owed - principal_repaid;

    Ok(ProceedsSplit {
        principal_repaid,
        interest_repaid,
        penalty,
        surplus_to_borrower: left,
        shortfall: if input.closes_position {
            shortfall
        } else {
            Amount::ZERO
        },
    })
}

pub fn describe_ltv(bps: i64) -> String {
    if bps == MAX_SAFE_INTEGER {
        return "unsecured".to_owned();
    }
    let sign = if bps < 0 { "-" } else { "" };
    let abs = bps.unsigned_abs();
    format!("{sign}{}.{:02}%", abs / 100, abs % 100)
}

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::money::format_amount;

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn at(iso: &str) -> Instant {
        service_kit::time::js_date(iso).unwrap()
    }

    #[test]
    fn ltv_is_exact_integer_bps() {
        assert_eq!(ltv_bps(amt("5000"), amt("10000")).unwrap(), 5_000);
        assert_eq!(ltv_bps(amt("7500"), amt("10000")).unwrap(), 7_500);
        assert_eq!(ltv_bps(amt("1"), amt("3")).unwrap(), 3_334);
    }

    #[test]
    fn ltv_rounds_up_so_a_position_fractionally_over_is_over() {
        let collateral = amt("10000");
        assert_eq!(
            ltv_bps(amt("7500") + Amount::from_scaled(1), collateral).unwrap(),
            7_501
        );
        assert_eq!(ltv_bps(amt("7500"), collateral).unwrap(), 7_500);
    }

    #[test]
    fn zero_collateral_against_debt_is_unsecured() {
        assert_eq!(ltv_bps(amt("100"), Amount::ZERO).unwrap(), MAX_SAFE_INTEGER);
        assert_eq!(ltv_bps(Amount::ZERO, Amount::ZERO).unwrap(), 0);
        assert_eq!(ltv_bps(amt("0.1") + amt("0.2"), amt("1")).unwrap(), 3_000);
        assert_eq!(
            ltv_bps(-Amount::from_scaled(1), Amount::from_scaled(1))
                .unwrap_err()
                .code,
            "bank.risk_invalid"
        );
        assert_eq!(
            ltv_bps(Amount::from_scaled(1), -Amount::from_scaled(1))
                .unwrap_err()
                .code,
            "bank.risk_invalid"
        );
    }

    #[test]
    fn daily_interest_rounds_down_and_compounds() {
        let daily = daily_loan_interest(amt("1000"), 1_000, DAYS_PER_YEAR).unwrap();
        assert_eq!(format_amount(daily), "0.273972602739726027");
        assert_eq!(
            daily_loan_interest(amt("1000"), 0, DAYS_PER_YEAR).unwrap(),
            Amount::ZERO
        );
        assert_eq!(
            daily_loan_interest(Amount::ZERO, 1_000, DAYS_PER_YEAR).unwrap(),
            Amount::ZERO
        );
        let err = daily_loan_interest(amt("1000"), -1, DAYS_PER_YEAR).unwrap_err();
        assert_eq!(err.code, "bank.risk_invalid");
        assert_eq!(
            err.message,
            "APR must be a non-negative integer in bps, got -1"
        );

        let mut debt = amt("1000");
        let mut charges = Vec::new();
        for _ in 0..3 {
            let c = daily_loan_interest(debt, 3_650, DAYS_PER_YEAR).unwrap();
            charges.push(c);
            debt += c;
        }
        assert_eq!(format_amount(charges[0]), "1");
        assert!(charges[1] > charges[0]);
        assert!(charges[2] > charges[1]);
    }

    #[test]
    fn accrual_days_charge_each_day_once() {
        let opened = at("2026-01-01T12:00:00Z");
        let none: Vec<String> = Vec::new();
        assert_eq!(
            days_to_accrue(None, opened, at("2026-01-01T23:59:00Z"), 400).unwrap(),
            none
        );
        assert_eq!(
            days_to_accrue(None, opened, at("2026-01-02T00:00:01Z"), 400).unwrap(),
            vec!["2026-01-02"]
        );
        assert_eq!(
            days_to_accrue(Some("2026-01-02"), opened, at("2026-01-05T06:00:00Z"), 400).unwrap(),
            vec!["2026-01-03", "2026-01-04", "2026-01-05"]
        );
        assert_eq!(
            days_to_accrue(Some("2026-01-05"), opened, at("2026-01-05T23:00:00Z"), 400).unwrap(),
            none
        );
        let err = days_to_accrue(Some("2026-01-01"), opened, at("2027-06-01T00:00:00Z"), 400)
            .unwrap_err();
        assert_eq!(err.code, "bank.accrual_backlog");
        assert!(err.message.contains("refusing to compound"));
        assert!(
            err.message
                .starts_with("Loan has 401+ unaccrued days since 2026-01-01")
        );
        assert_eq!(accrual_day(at("2026-03-01T23:30:00Z")), "2026-03-01");
    }

    #[test]
    fn policy_coherence() {
        assert!(assert_policy_coherent(&DEFAULT_LIQUIDATION_POLICY, 6_000).is_ok());
        let p = LiquidationPolicy {
            liquidation_ltv_bps: 7_000,
            margin_call_ltv_bps: 7_500,
            ..DEFAULT_LIQUIDATION_POLICY
        };
        let e = assert_policy_coherent(&p, 6_000).unwrap_err();
        assert!(e.message.contains("Incoherent policy"));
        assert_eq!(e.code, "bank.policy_incoherent");
        let p = LiquidationPolicy {
            target_ltv_bps: 7_600,
            ..DEFAULT_LIQUIDATION_POLICY
        };
        assert!(
            assert_policy_coherent(&p, 6_000)
                .unwrap_err()
                .message
                .contains("still in margin call")
        );
        assert!(
            assert_policy_coherent(&DEFAULT_LIQUIDATION_POLICY, 7_500)
                .unwrap_err()
                .message
                .contains("Incoherent policy")
        );
    }

    const NOW: &str = "2026-06-01T12:00:00Z";

    fn mark(price: &str, asset_id: &str) -> Mark {
        Mark {
            asset_id: asset_id.to_owned(),
            price: amt(price),
            as_of: at(NOW),
        }
    }

    fn ladder(debt: &str, collateral: Amount, called_ms_ago: Option<i64>) -> LadderInput {
        let now = at(NOW);
        LadderInput {
            debt: amt(debt),
            debt_mark: mark("1", "USDT"),
            collateral,
            collateral_mark: mark("10000", "BTC"),
            policy: DEFAULT_LIQUIDATION_POLICY,
            margin_called_at: called_ms_ago.map(|ms| Instant(now.0 - ms)),
            now,
        }
    }

    const TWO_HOURS: i64 = 2 * 3_600_000;

    #[test]
    fn the_ladder_calls_before_it_liquidates() {
        let rung = plan_liquidation(&ladder("5000", amt("1"), None)).unwrap();
        assert_eq!(rung, LadderRung::None { ltv_bps: 5_000 });
        let rung = plan_liquidation(&ladder("8000", amt("1"), None)).unwrap();
        assert_eq!(rung, LadderRung::MarginCall { ltv_bps: 8_000 });
        let rung = plan_liquidation(&ladder("9000", amt("1"), None)).unwrap();
        assert_eq!(rung.action(), LadderAction::MarginCall);
        let rung = plan_liquidation(&ladder("9000", amt("1"), Some(60_000))).unwrap();
        assert_eq!(rung.action(), LadderAction::MarginCall);
        let rung = plan_liquidation(&ladder("9000", amt("1"), Some(TWO_HOURS))).unwrap();
        let LadderRung::Liquidate {
            grace_waived,
            collateral_to_sell,
            closes_position,
            ..
        } = rung
        else {
            panic!("expected a liquidation, got {rung:?}");
        };
        assert!(!grace_waived);
        assert!(collateral_to_sell < amt("1"));
        assert!(!closes_position);
    }

    #[test]
    fn grace_is_waived_past_insolvency_and_says_so() {
        let rung = plan_liquidation(&ladder("9600", amt("1"), None)).unwrap();
        assert!(matches!(
            rung,
            LadderRung::Liquidate {
                grace_waived: true,
                ..
            }
        ));
    }

    #[test]
    fn one_rung_is_capped_at_max_tranche() {
        let mut input = ladder("9900", amt("1"), Some(TWO_HOURS));
        input.policy.max_tranche_bps = 2_500;
        let rung = plan_liquidation(&input).unwrap();
        let LadderRung::Liquidate {
            collateral_to_sell, ..
        } = rung
        else {
            panic!("expected a liquidation, got {rung:?}");
        };
        assert_eq!(collateral_to_sell, amt("0.25"));
    }

    #[test]
    fn the_sale_rounds_down_and_never_overshoots_the_target() {
        let rung = plan_liquidation(&ladder("8600", amt("1"), Some(TWO_HOURS))).unwrap();
        let LadderRung::Liquidate {
            collateral_to_sell, ..
        } = rung
        else {
            panic!("expected a liquidation, got {rung:?}");
        };
        let proceeds = mul_rounded(collateral_to_sell, amt("10000"), Rounding::Floor);
        let debt_after = amt("8600") - proceeds;
        let collateral_after = amt("1") - collateral_to_sell;
        let ltv_after = ltv_bps(
            debt_after,
            mul_rounded(collateral_after, amt("10000"), Rounding::Floor),
        )
        .unwrap();
        assert!(ltv_after >= DEFAULT_LIQUIDATION_POLICY.target_ltv_bps);
    }

    #[test]
    fn a_non_positive_mark_is_refused() {
        let mut input = ladder("9000", amt("1"), Some(TWO_HOURS));
        input.collateral_mark.price = Amount::ZERO;
        let e = plan_liquidation(&input).unwrap_err();
        assert_eq!(e.code, "bank.mark_invalid");
        assert_eq!(
            e.message,
            "Non-positive mark (BTC=0, USDT=1) — refusing to plan a liquidation against it"
        );
    }

    #[test]
    fn no_ladder_once_the_collateral_is_gone() {
        let rung = plan_liquidation(&ladder("1000", Amount::ZERO, Some(TWO_HOURS))).unwrap();
        assert_eq!(rung.action(), LadderAction::None);
        assert_eq!(rung.ltv_bps(), MAX_SAFE_INTEGER);
    }

    #[test]
    fn a_full_sale_does_not_false_cure() {
        let called = Some(at("2026-06-01T11:00:00Z"));
        assert!(is_margin_call_cured(
            LadderAction::None,
            amt("5000"),
            amt("1"),
            called
        ));
        assert!(!is_margin_call_cured(
            LadderAction::None,
            amt("40"),
            Amount::ZERO,
            called
        ));
        assert!(!is_margin_call_cured(
            LadderAction::MarginCall,
            amt("5000"),
            amt("1"),
            called
        ));
        assert!(!is_margin_call_cured(
            LadderAction::None,
            amt("5000"),
            amt("1"),
            None
        ));
    }

    fn split(proceeds: &str, interest: &str, principal: &str, closes: bool) -> ProceedsSplit {
        split_proceeds(&ProceedsInput {
            proceeds: amt(proceeds),
            interest_owed: amt(interest),
            principal_owed: amt(principal),
            penalty_bps: 200,
            closes_position: closes,
        })
        .unwrap()
    }

    #[test]
    fn the_waterfall_pays_penalty_interest_principal_then_borrower() {
        let s = split("1000", "50", "500", true);
        assert_eq!(format_amount(s.penalty), "20");
        assert_eq!(format_amount(s.interest_repaid), "50");
        assert_eq!(format_amount(s.principal_repaid), "500");
        assert_eq!(format_amount(s.surplus_to_borrower), "430");
        assert_eq!(s.shortfall, Amount::ZERO);
        assert_eq!(
            s.penalty + s.interest_repaid + s.principal_repaid + s.surplus_to_borrower,
            amt("1000")
        );

        assert!(split("10000", "0", "1000", true).surplus_to_borrower > amt("8000"));

        let s = split("400", "50", "1000", true);
        assert_eq!(s.penalty, Amount::ZERO);
        assert_eq!(format_amount(s.interest_repaid), "50");
        assert_eq!(format_amount(s.principal_repaid), "350");
        assert_eq!(format_amount(s.shortfall), "650");
        assert_eq!(s.surplus_to_borrower, Amount::ZERO);

        let s = split("100", "0", "1000", false);
        assert_eq!(s.shortfall, Amount::ZERO);
        assert_eq!(format_amount(s.principal_repaid), "100");

        let s = split("10", "50", "1000", true);
        assert_eq!(format_amount(s.interest_repaid), "10");
        assert_eq!(s.principal_repaid, Amount::ZERO);
        assert_eq!(format_amount(s.shortfall), "1000");
        assert_eq!(
            s.interest_repaid + s.principal_repaid + s.penalty + s.surplus_to_borrower,
            amt("10")
        );

        let e = split_proceeds(&ProceedsInput {
            proceeds: Amount::ZERO,
            interest_owed: Amount::ZERO,
            principal_owed: Amount::ZERO,
            penalty_bps: 200,
            closes_position: true,
        })
        .unwrap_err();
        assert_eq!(e.code, "bank.risk_invalid");
    }

    #[test]
    fn valuation_refuses_a_missing_mark_and_rounds_as_asked() {
        let mut marks = BTreeMap::new();
        marks.insert("BTC".to_owned(), mark("3", "BTC"));
        let h = |q: Amount| {
            vec![Holding {
                asset_id: "BTC".to_owned(),
                quantity: q,
            }]
        };
        assert_eq!(
            value_at(&h(Amount::from_scaled(1)), &marks, Round::Floor).unwrap(),
            Amount::from_scaled(3)
        );
        let third = Amount::from_scaled(1);
        let mut thin = BTreeMap::new();
        thin.insert("BTC".to_owned(), mark("0.5", "BTC"));
        assert_eq!(
            value_at(&h(third), &thin, Round::Floor).unwrap(),
            Amount::ZERO
        );
        assert_eq!(
            value_at(&h(third), &thin, Round::Ceil).unwrap(),
            Amount::from_scaled(1)
        );
        let missing = vec![Holding {
            asset_id: "ETH".to_owned(),
            quantity: Amount::from_scaled(1),
        }];
        let e = value_at(&missing, &marks, Round::Floor).unwrap_err();
        assert_eq!(e.code, "bank.mark_missing");
        assert_eq!(
            e.message,
            "No mark for ETH — cannot value a position with a missing price"
        );

        let p = mark_portfolio(
            &[LoanExposure {
                loan_id: "a".to_owned(),
                debt_asset_id: "USDT".to_owned(),
                debt: amt("5000"),
                collateral_asset_id: "BTC".to_owned(),
                collateral: amt("1"),
            }],
            &{
                let mut m = BTreeMap::new();
                m.insert("USDT".to_owned(), mark("1", "USDT"));
                m.insert("BTC".to_owned(), mark("10000", "BTC"));
                m
            },
        )
        .unwrap();
        assert_eq!(p.portfolio_ltv_bps, 5_000);
        assert_eq!(p.loans[0].ltv_bps, 5_000);
    }

    #[test]
    fn describe_ltv_reads_as_the_typescript_does() {
        assert_eq!(describe_ltv(MAX_SAFE_INTEGER), "unsecured");
        assert_eq!(describe_ltv(7_501), "75.01%");
        assert_eq!(describe_ltv(5), "0.05%");
        assert_eq!(describe_ltv(0), "0.00%");
    }
}
