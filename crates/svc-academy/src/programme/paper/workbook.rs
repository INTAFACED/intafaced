use service_kit::schema::{Value, js_trim};
use service_kit::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaperMarketRef {
    pub market_id: String,
    pub paper: bool,
    pub symbol: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrillStep {
    pub id: String,
    pub instruction: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaperFillRef {
    pub fill_id: String,
    pub market_id: String,
    pub recorded_at: Instant,
    pub side: Option<String>,
    pub price: Option<String>,
    pub size: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DrillStatus {
    Active,
    Complete,
    Refused,
}

impl DrillStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            DrillStatus::Active => "active",
            DrillStatus::Complete => "complete",
            DrillStatus::Refused => "refused",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefuseReason {
    NotPaper,
    NoMarket,
    UnknownStep,
    BadFill,
}

impl RefuseReason {
    pub fn as_str(self) -> &'static str {
        match self {
            RefuseReason::NotPaper => "not_paper",
            RefuseReason::NoMarket => "no_market",
            RefuseReason::UnknownStep => "unknown_step",
            RefuseReason::BadFill => "bad_fill",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrillRun {
    pub workbook_slug: String,
    pub market_id: String,
    pub symbol: String,
    pub steps: Vec<DrillStep>,
    pub completed_step_ids: Vec<String>,
    pub status: DrillStatus,
    pub refuse_reason: Option<RefuseReason>,
    pub fill_refs: Vec<PaperFillRef>,
    pub simulated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrillRefused {
    pub reason: RefuseReason,
    pub message: String,
}

pub type DrillResult = Result<DrillRun, DrillRefused>;

fn refused(reason: RefuseReason, message: impl Into<String>) -> DrillResult {
    Err(DrillRefused {
        reason,
        message: message.into(),
    })
}

pub fn foundations_paper_steps() -> Vec<DrillStep> {
    [
        (
            "size-from-invalidation",
            "Size a risk-first entry from an invalidation level (paper only).",
        ),
        (
            "limit-cancel",
            "Place a limit that does not fill; cancel cleanly (paper only).",
        ),
        (
            "prewritten-stop",
            "Hit a stop you wrote before entry (paper only).",
        ),
    ]
    .iter()
    .map(|(id, instruction)| DrillStep {
        id: (*id).to_owned(),
        instruction: (*instruction).to_owned(),
    })
    .collect()
}

pub fn start_paper_drill(
    workbook_slug: &str,
    market: Option<&PaperMarketRef>,
    steps: Option<&[DrillStep]>,
) -> DrillResult {
    let Some(market) = market else {
        return refused(
            RefuseReason::NoMarket,
            "No market ref — refuse paper drill (fail closed).",
        );
    };
    if !market.paper {
        return refused(
            RefuseReason::NotPaper,
            format!(
                "Market {} is not paper — refuse drill (no live risk).",
                market.market_id
            ),
        );
    }
    Ok(DrillRun {
        workbook_slug: workbook_slug.to_owned(),
        market_id: market.market_id.clone(),
        symbol: market.symbol.clone(),
        steps: steps.map_or_else(foundations_paper_steps, <[DrillStep]>::to_vec),
        completed_step_ids: Vec::new(),
        status: DrillStatus::Active,
        refuse_reason: None,
        fill_refs: Vec::new(),
        simulated: true,
    })
}

fn already_refused(run: &DrillRun) -> DrillResult {
    refused(
        run.refuse_reason.unwrap_or(RefuseReason::NotPaper),
        "Run already refused.",
    )
}

pub fn complete_drill_step(run: &DrillRun, step_id: &str) -> DrillResult {
    if run.status == DrillStatus::Refused {
        return already_refused(run);
    }
    if !run.steps.iter().any(|s| s.id == step_id) {
        return refused(RefuseReason::UnknownStep, format!("Unknown step {step_id}"));
    }
    if run.completed_step_ids.iter().any(|id| id == step_id) {
        return Ok(run.clone());
    }
    let mut next = run.clone();
    next.completed_step_ids.push(step_id.to_owned());
    next.status = if next.completed_step_ids.len() >= run.steps.len() {
        DrillStatus::Complete
    } else {
        DrillStatus::Active
    };
    Ok(next)
}

fn js_typeof(v: &Value) -> &'static str {
    match v {
        Value::Undefined => "undefined",
        Value::Null | Value::Array(_) | Value::Object(_) | Value::Date(_) => "object",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
    }
}

fn published_decimal(raw: &Value) -> Result<String, String> {
    let Some(text) = raw.as_str() else {
        return Err(format!("must be a decimal string, got {}", js_typeof(raw)));
    };
    let trimmed = js_trim(text);
    if trimmed.is_empty() {
        return Err("must not be blank".to_owned());
    }
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let ok = match trimmed.split_once('.') {
        Some((whole, frac)) => digits(whole) && digits(frac),
        None => digits(trimmed),
    };
    if !ok {
        return Err(format!(
            "\"{trimmed}\" is not a non-negative decimal string"
        ));
    }
    Ok(trimmed.to_owned())
}

#[derive(Debug, Clone, PartialEq)]
pub struct FillIn {
    pub fill_id: String,
    pub market_id: String,
    pub recorded_at: Option<Instant>,
    pub side: Value,
    pub price: Value,
    pub size: Value,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

pub fn attach_paper_fill_ref(run: &DrillRun, input: &FillIn) -> DrillResult {
    if run.status == DrillStatus::Refused {
        return already_refused(run);
    }
    let fill_id = js_trim(&input.fill_id).to_owned();
    let n = utf16_len(&fill_id);
    if !(1..=128).contains(&n) {
        return refused(
            RefuseReason::BadFill,
            "fillId required (1–128 chars) — no invent fill.",
        );
    }
    if js_trim(&input.market_id).is_empty() {
        return refused(RefuseReason::BadFill, "marketId required on fill ref.");
    }
    if input.market_id != run.market_id {
        return refused(
            RefuseReason::BadFill,
            format!(
                "Fill market {} does not match drill market {}",
                input.market_id, run.market_id
            ),
        );
    }

    let side = match &input.side {
        Value::Undefined => None,
        Value::String(s) if s == "buy" || s == "sell" => Some(s.clone()),
        _ => {
            return refused(
                RefuseReason::BadFill,
                format!("Fill {fill_id}: side must be \"buy\" or \"sell\"."),
            );
        }
    };
    let price = match &input.price {
        Value::Undefined => None,
        raw => match published_decimal(raw) {
            Ok(v) => Some(v),
            Err(why) => {
                return refused(
                    RefuseReason::BadFill,
                    format!("Fill {fill_id}: price {why}."),
                );
            }
        },
    };
    let size = match &input.size {
        Value::Undefined => None,
        raw => match published_decimal(raw) {
            Ok(v) => Some(v),
            Err(why) => {
                return refused(
                    RefuseReason::BadFill,
                    format!("Fill {fill_id}: size {why}."),
                );
            }
        },
    };

    if let Some(existing) = run.fill_refs.iter().find(|f| f.fill_id == fill_id) {
        if existing.market_id != input.market_id {
            return refused(
                RefuseReason::BadFill,
                format!("Fill {fill_id}: marketId conflicts with prior attach"),
            );
        }
        let conflicts = |new: &Option<String>, old: &Option<String>| matches!((new, old), (Some(a), Some(b)) if a != b);
        if conflicts(&side, &existing.side) {
            return refused(
                RefuseReason::BadFill,
                format!("Fill {fill_id}: side conflicts with prior attach"),
            );
        }
        if conflicts(&price, &existing.price) {
            return refused(
                RefuseReason::BadFill,
                format!("Fill {fill_id}: price conflicts with prior attach"),
            );
        }
        if conflicts(&size, &existing.size) {
            return refused(
                RefuseReason::BadFill,
                format!("Fill {fill_id}: size conflicts with prior attach"),
            );
        }
        return Ok(run.clone());
    }
    let keep = |v: Option<String>| v.filter(|s| !s.is_empty());
    let mut next = run.clone();
    next.fill_refs.push(PaperFillRef {
        fill_id,
        market_id: input.market_id.clone(),
        recorded_at: input.recorded_at.unwrap_or_else(crate::door::system_now),
        side: keep(side),
        price: keep(price),
        size: keep(size),
    });
    Ok(next)
}

pub fn replay_paper_drill(
    slug: &str,
    kind: Option<&str>,
    market: Option<&PaperMarketRef>,
    completed_step_ids: &[String],
    fills: &[FillIn],
    steps: Option<&[DrillStep]>,
) -> DrillResult {
    let mut run = start_paper_drill_for_catalog_item(slug, kind, market, steps)?;
    for step_id in completed_step_ids {
        run = complete_drill_step(&run, step_id)?;
    }
    for fill in fills {
        run = attach_paper_fill_ref(&run, fill)?;
    }
    Ok(run)
}

pub fn list_paper_fill_refs(run: &DrillRun) -> &[PaperFillRef] {
    &run.fill_refs
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrillProgress {
    pub simulated: bool,
    pub real_money: bool,
    pub workbook_slug: String,
    pub status: DrillStatus,
    pub step_count: usize,
    pub completed_count: usize,
    pub ratio: String,
    pub fill_count: usize,
}

#[expect(
    clippy::cast_precision_loss,
    reason = "step counts are tiny; the TypeScript divides doubles"
)]
fn as_f64(n: usize) -> f64 {
    n as f64
}

pub fn to_fixed(x: f64, digits: usize) -> String {
    let exact = format!("{x:.1100}");
    let (whole, frac) = exact.split_once('.').unwrap_or((exact.as_str(), ""));
    let mut kept: Vec<u8> = whole.bytes().chain(frac.bytes().take(digits)).collect();
    let next = frac.as_bytes().get(digits).copied().unwrap_or(b'0');
    if next >= b'5' {
        let mut i = kept.len();
        loop {
            if i == 0 {
                kept.insert(0, b'1');
                break;
            }
            i -= 1;
            match kept.get_mut(i) {
                Some(d) if *d == b'9' => *d = b'0',
                Some(d) => {
                    *d += 1;
                    break;
                }
                None => break,
            }
        }
    }
    let split = kept.len() - digits;
    let text = String::from_utf8(kept).unwrap_or_default();
    if digits == 0 {
        text
    } else {
        format!("{}.{}", &text[..split], &text[split..])
    }
}

#[expect(
    clippy::float_arithmetic,
    reason = "a step-count ratio, never money; JavaScript divides doubles"
)]
pub fn drill_progress(run: &DrillRun) -> DrillProgress {
    let step_count = run.steps.len();
    let completed_count = if run.status == DrillStatus::Refused {
        0
    } else {
        run.completed_step_ids.len()
    };
    let ratio = if step_count == 0 {
        "0.0000".to_owned()
    } else {
        to_fixed(as_f64(completed_count) / as_f64(step_count), 4)
    };
    DrillProgress {
        simulated: true,
        real_money: false,
        workbook_slug: run.workbook_slug.clone(),
        status: run.status,
        step_count,
        completed_count,
        ratio,
        fill_count: run.fill_refs.len(),
    }
}

pub fn assert_workbook_kind(kind: Option<&str>) -> bool {
    kind == Some("workbook")
}

pub fn start_paper_drill_for_catalog_item(
    slug: &str,
    kind: Option<&str>,
    market: Option<&PaperMarketRef>,
    steps: Option<&[DrillStep]>,
) -> DrillResult {
    if !assert_workbook_kind(kind) {
        return refused(
            RefuseReason::UnknownStep,
            format!("Catalog item {slug} is not a workbook — refuse paper drill invent."),
        );
    }
    start_paper_drill(slug, market, steps)
}

pub fn remaining_step_ids(run: &DrillRun) -> Vec<String> {
    run.steps
        .iter()
        .map(|s| s.id.clone())
        .filter(|id| run.status == DrillStatus::Refused || !run.completed_step_ids.contains(id))
        .collect()
}

pub fn is_drill_complete(run: &DrillRun) -> bool {
    run.status == DrillStatus::Complete && remaining_step_ids(run).is_empty()
}
