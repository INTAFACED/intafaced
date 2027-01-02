use service_kit::json::Json;
use service_kit::money::{
    Amount, MAX_AMOUNT, Rounding, format_amount, is_js_whitespace, mul_ratio, parse_amount,
};
use service_kit::schema::{Outcome as Parsed, Value, js_trim};

use crate::db::Store;
use crate::errors::{self, Failure};
use crate::posting::Posting;
use crate::posting::gate::{Caller, grant_for};

pub const NAMES: [&str; 20] = [
    "academyPurchase",
    "academyPurchaseRefund",
    "chargeEarn",
    "chargeCollect",
    "campaignRewardLock",
    "campaignRewardForfeit",
    "campaignBudgetFund",
    "rewardOwe",
    "rewardPayOut",
    "rewardReclaim",
    "sweepFeesToRewards",
    "builderFeeEarn",
    "builderFeeReceive",
    "ownFundsMove",
    "feeShareBudgetFund",
    "feeShareOwe",
    "merchantFeeEarn",
    "partnerFeeEarn",
    "partnerShareEarn",
    "partnerShareReturn",
];

const ACADEMY: &str = "academy";
const KEY_MAX: usize = 200;

#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    pub post: Json,
    pub idempotency_key: String,
    pub module: String,
    pub reason: String,
}

fn input_invalid(named: &str, why: &str) -> Failure {
    Failure::ledger(errors::POST_RECIPE_INPUT_INVALID, format!("{named}: {why}"))
}

fn joined(path: &[Json]) -> String {
    path.iter()
        .map(|p| match p {
            Json::String(s) => s.clone(),
            other => other.compact(),
        })
        .collect::<Vec<_>>()
        .join(".")
}

pub fn prepare(caller: Option<&Caller>, body: Option<&Json>) -> Result<Prepared, Failure> {
    let sent = match body {
        Some(o @ Json::Object(_)) => o.get("recipe"),
        _ => None,
    };
    let Some(named) = sent.and_then(|v| match v {
        Json::String(s) => NAMES.iter().copied().find(|n| n == s),
        _ => None,
    }) else {
        let shown = sent.map_or_else(|| "null".to_owned(), Json::compact);
        return Err(Failure::ledger(
            errors::POST_RECIPE_UNKNOWN,
            format!("postRecipe does not post {shown}."),
        ));
    };
    let grant = match caller {
        Some(Caller::Bound(service)) => Some(grant_for(service, named).ok_or_else(|| {
            Failure::ledger(
                errors::CALLER_FORBIDDEN,
                format!("Caller {service} may not post recipe {named}."),
            )
        })?),
        _ => None,
    };
    let value = body.map_or(Value::Undefined, Value::from_json);
    let input = match crate::door::parse("postRecipe", value) {
        Ok(Parsed::Ok(parsed)) => parsed.to_json().unwrap_or(Json::Null),
        Ok(Parsed::Issues(issues)) => {
            let why = issues.first().map_or_else(
                || "invalid".to_owned(),
                |issue| {
                    let path = joined(issue.path());
                    let at = if path.is_empty() { "(body)" } else { &path };
                    format!("{at}: {}", issue.message())
                },
            );
            return Err(input_invalid(named, &why));
        }
        Err(_) => return Err(Failure::Fault),
    };
    let fields = input.get("input").cloned().unwrap_or(Json::Null);
    let request = match named {
        "rewardOwe" => reward_owe(&fields)?,
        "feeShareBudgetFund" => fee_share_budget_fund(&fields)?,
        "feeShareOwe" => fee_share_owe(&fields)?,
        "merchantFeeEarn" => merchant_fee_earn(&fields)?,
        "partnerFeeEarn" => partner_fee_earn(&fields)?,
        _ => build(named, &fields).map_err(|why| input_invalid(named, &why))?,
    };
    if let (Some(Caller::Bound(service)), Some(module)) = (caller, grant)
        && module != request.module
    {
        return Err(Failure::ledger(
            errors::CALLER_FORBIDDEN,
            format!(
                "Caller {service} may not post module {} as {named}.",
                request.module
            ),
        ));
    }
    let post = match crate::door::parse("post", Value::from_json(&request.wire())) {
        Ok(Parsed::Ok(parsed)) => parsed.to_json().unwrap_or(Json::Null),
        Ok(Parsed::Issues(issues)) => {
            return Err(Failure::Zod(service_kit::schema::message(&issues)));
        }
        Err(_) => return Err(Failure::Fault),
    };
    Ok(Prepared {
        post,
        idempotency_key: request.idempotency_key,
        module: request.module,
        reason: request.reason,
    })
}

pub fn answer(
    store: &Store,
    posting: &Posting,
    caller: Option<&Caller>,
    mode: &str,
    body: Option<&Json>,
    signed_at_s: Option<i64>,
) -> Result<Json, Failure> {
    let prepared = prepare(caller, body)?;
    let ack = super::post(store, posting, caller, mode, &prepared.post, signed_at_s)?;
    let Json::Object(mut reply) = ack else {
        return Err(Failure::Fault);
    };
    reply.push((
        "idempotencyKey".to_owned(),
        Json::str(prepared.idempotency_key),
    ));
    reply.push(("module".to_owned(), Json::str(prepared.module)));
    reply.push(("reason".to_owned(), Json::str(prepared.reason)));
    match crate::door::parse("postRecipeReply", Value::from_json(&Json::Object(reply))) {
        Ok(Parsed::Ok(checked)) => checked.to_json().ok_or(Failure::Fault),
        _ => Err(Failure::Fault),
    }
}

struct Leg {
    account: Json,
    direction: &'static str,
    amount: Amount,
}

fn available(owner_type: &str, owner_id: &str, asset_id: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset_id)),
        ("kind", Json::str("available")),
    ])
}

impl Leg {
    fn available(
        owner_type: &str,
        owner_id: &str,
        asset_id: &str,
        direction: &'static str,
        amount: Amount,
    ) -> Leg {
        Leg {
            account: available(owner_type, owner_id, asset_id),
            direction,
            amount,
        }
    }
}

struct Request {
    idempotency_key: String,
    module: String,
    reason: String,
    meta: Vec<(String, Json)>,
    entries: Vec<Leg>,
}

impl Request {
    fn wire(&self) -> Json {
        let entries = self
            .entries
            .iter()
            .map(|e| {
                Json::obj([
                    ("account", e.account.clone()),
                    ("direction", Json::str(e.direction)),
                    ("amount", Json::str(format_amount(e.amount))),
                ])
            })
            .collect();
        Json::obj([
            ("idempotencyKey", Json::str(self.idempotency_key.clone())),
            ("module", Json::str(self.module.clone())),
            ("reason", Json::str(self.reason.clone())),
            ("meta", Json::Object(self.meta.clone())),
            ("entries", Json::Array(entries)),
        ])
    }
}

fn build(named: &str, input: &Json) -> Result<Request, String> {
    let text = |k: &str| match input.get(k) {
        Some(Json::String(s)) => s.as_str(),
        _ => "",
    };
    match named {
        "chargeEarn" => return charge_earn(input),
        "chargeCollect" => return charge_collect(input),
        "sweepFeesToRewards" => return sweep_fees_to_rewards(input),
        "campaignRewardLock" | "campaignRewardForfeit" => {
            return campaign_lock(named, input);
        }
        "campaignBudgetFund" => return campaign_budget_fund(input),
        "rewardPayOut" => return reward_pay_out(input),
        "rewardReclaim" => return reward_reclaim(input),
        "builderFeeEarn" | "builderFeeReceive" => return builder_fee(named, input),
        "ownFundsMove" => return own_funds_move(input),
        "partnerShareEarn" | "partnerShareReturn" => return partner_share(named, input),
        _ => {}
    }
    let amount = parse_amount(text("amount"))?;
    let refund = named == "academyPurchaseRefund";
    let place = input.get(if refund { "from" } else { "to" });
    academy(
        refund,
        text("course"),
        text("userId"),
        text("n"),
        text("assetId"),
        amount,
        place,
        text("paymentId"),
    )
}

fn is_course(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    !b.is_empty()
        && b.len() <= 64
        && b.first().is_some_and(ok)
        && b.iter().skip(1).all(|c| ok(c) || *c == b'-')
}

fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
}

fn is_chain_tx(s: &str) -> bool {
    s.len() == 66
        && s.starts_with("0x")
        && s.bytes()
            .skip(2)
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn is_place_id(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok)
        && b.iter()
            .skip(1)
            .all(|c| ok(c) || matches!(c, b':' | b'_' | b'-'))
}

fn place_owner(place: Option<&Json>) -> Result<String, String> {
    let kind = match place.and_then(|p| p.get("kind")) {
        Some(Json::String(k)) => k.as_str(),
        _ => "",
    };
    let (field, prefix) = match kind {
        "venue-builder-account" => ("venueId", "venue-builder-account:"),
        "partner-reserve" => ("partnerId", "partner-reserve:"),
        _ => ("walletId", "treasury-wallet:"),
    };
    let id = match place.and_then(|p| p.get(field)) {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    if !is_place_id(&id) {
        return Err(format!(
            "{kind} needs a lower-case id, got {}",
            Json::str(id.clone()).compact()
        ));
    }
    Ok(format!("{prefix}{id}"))
}

#[allow(
    clippy::too_many_arguments,
    reason = "the recipe's own inputs, one each"
)]
fn academy(
    refund: bool,
    course: &str,
    user_id: &str,
    n: &str,
    asset_id: &str,
    amount: Amount,
    place: Option<&Json>,
    payment_id: &str,
) -> Result<Request, String> {
    if !is_course(course) {
        return Err("course must be a lower-case course id: letters, digits and dashes, at most 64 characters".to_owned());
    }
    if !is_uuid(user_id) {
        return Err("userId must be the buyer's id as stored (a lowercase UUID)".to_owned());
    }
    if n.is_empty() || n.starts_with('0') || !n.bytes().all(|c| c.is_ascii_digit()) {
        return Err("n must be a whole number, at least one".to_owned());
    }
    if js_trim(asset_id).is_empty() || js_trim(asset_id) != asset_id {
        return Err("assetId is required, with no surrounding spaces".to_owned());
    }
    if amount <= Amount::ZERO {
        return Err("an academy purchase amount must be above zero".to_owned());
    }
    if !is_chain_tx(payment_id) {
        return Err(
            "paymentId must be the chain transaction hash: lowercase 0x and 64 hex characters"
                .to_owned(),
        );
    }
    let place = place_owner(place)?;
    let purchase_key = format!("academy:purchase:{course}:{user_id}:{n}");
    let key = if refund {
        format!("academy:refund:{course}:{user_id}:{n}")
    } else {
        purchase_key.clone()
    };
    if key.encode_utf16().count() > KEY_MAX {
        return Err(format!(
            "the post key would be longer than {KEY_MAX} characters"
        ));
    }
    let s = |v: &str| Json::str(v.to_owned());
    let house = |direction| {
        Leg::available(
            "house",
            &format!("fees:{ACADEMY}"),
            asset_id,
            direction,
            amount,
        )
    };
    let at_place = |direction| Leg::available("treasury", &place, asset_id, direction, amount);
    Ok(if refund {
        Request {
            idempotency_key: key,
            module: ACADEMY.to_owned(),
            reason: "academy.purchase.refunded".to_owned(),
            meta: vec![
                ("course".to_owned(), s(course)),
                ("userId".to_owned(), s(user_id)),
                ("purchaseKey".to_owned(), s(&purchase_key)),
                ("paymentId".to_owned(), s(payment_id)),
                ("from".to_owned(), s(&place)),
            ],
            entries: vec![house("credit"), at_place("debit")],
        }
    } else {
        Request {
            idempotency_key: key,
            module: ACADEMY.to_owned(),
            reason: "academy.purchase.posted".to_owned(),
            meta: vec![
                ("course".to_owned(), s(course)),
                ("userId".to_owned(), s(user_id)),
                ("paymentId".to_owned(), s(payment_id)),
                ("to".to_owned(), s(&place)),
            ],
            entries: vec![house("debit"), at_place("credit")],
        }
    })
}

fn field<'a>(input: &'a Json, k: &str) -> &'a str {
    match input.get(k) {
        Some(Json::String(s)) => s.as_str(),
        _ => "",
    }
}

fn is_module(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok) && b.iter().skip(1).all(|c| ok(c) || matches!(c, b'_' | b'-'))
}

fn is_ref(s: &str) -> bool {
    !s.is_empty() && !s.chars().any(|c| c == ':' || is_js_whitespace(c))
}

fn require_module(module: &str) -> Result<(), String> {
    if is_module(module) {
        Ok(())
    } else {
        Err("module must be a lower-case module id".to_owned())
    }
}

fn require_user(user_id: &str) -> Result<(), String> {
    if is_uuid(user_id) {
        Ok(())
    } else {
        Err("userId must be the customer's id as stored (a lowercase UUID)".to_owned())
    }
}

fn require_asset(asset_id: &str) -> Result<(), String> {
    if js_trim(asset_id).is_empty() || js_trim(asset_id) != asset_id {
        return Err("assetId is required, with no surrounding spaces".to_owned());
    }
    Ok(())
}

fn require_key(key: String) -> Result<String, String> {
    if key.encode_utf16().count() > KEY_MAX {
        return Err(format!(
            "the post key would be longer than {KEY_MAX} characters"
        ));
    }
    Ok(key)
}

fn receivable(
    module: &str,
    user_id: &str,
    asset_id: &str,
    direction: &'static str,
    amount: Amount,
) -> Leg {
    Leg::available(
        "treasury",
        &format!("charge-receivable:{module}.{user_id}"),
        asset_id,
        direction,
        amount,
    )
}

fn house_fees(module: &str, asset_id: &str, direction: &'static str, amount: Amount) -> Leg {
    Leg::available(
        "house",
        &format!("fees:{module}"),
        asset_id,
        direction,
        amount,
    )
}

fn charge_earn(input: &Json) -> Result<Request, String> {
    let per_unit = parse_amount(input.get("price").map_or("", |p| field(p, "perUnit")))?;
    let units_text = field(input, "units");
    let units: i128 = units_text
        .parse()
        .map_err(|_| "units must be a whole number, at least one".to_owned())?;
    let amount = per_unit
        .checked_times(units)
        .filter(|a| (-MAX_AMOUNT..=MAX_AMOUNT).contains(a))
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())?;
    let module = field(input, "module");
    let sale_id = field(input, "saleId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    require_module(module)?;
    if !is_ref(sale_id) {
        return Err("saleId must be an id with no spaces or colons".to_owned());
    }
    require_user(user_id)?;
    require_asset(asset_id)?;
    if units < 1 {
        return Err("units must be a whole number, at least one".to_owned());
    }
    if per_unit < Amount::ZERO {
        return Err("the price must be an amount, zero or more".to_owned());
    }
    if amount == Amount::ZERO {
        return Err("a charge must be above zero; a free sale posts nothing".to_owned());
    }
    let member = match input.get("memberUserId") {
        Some(Json::String(m)) => {
            require_user(m)?;
            Some(m.clone())
        }
        _ => None,
    };
    let key = require_key(format!("charge:earned:{module}:{sale_id}"))?;
    let mut meta = vec![
        ("saleId".to_owned(), Json::str(sale_id)),
        ("userId".to_owned(), Json::str(user_id)),
        ("perUnit".to_owned(), Json::str(format_amount(per_unit))),
        ("units".to_owned(), Json::str(units.to_string())),
    ];
    if let Some(m) = member {
        meta.push(("memberUserId".to_owned(), Json::str(m)));
    }
    Ok(Request {
        idempotency_key: key,
        module: module.to_owned(),
        reason: "charge.earned".to_owned(),
        meta,
        entries: vec![
            house_fees(module, asset_id, "debit", amount),
            receivable(module, user_id, asset_id, "credit", amount),
        ],
    })
}

fn charge_collect(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let module = field(input, "module");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let payment_id = field(input, "paymentId");
    require_module(module)?;
    require_user(user_id)?;
    require_asset(asset_id)?;
    if !is_ref(payment_id) {
        return Err("paymentId must be an id with no spaces or colons".to_owned());
    }
    if payment_id.encode_utf16().count() > 128 {
        return Err("paymentId must be at most 128 characters".to_owned());
    }
    if amount <= Amount::ZERO {
        return Err("a collected charge must be above zero".to_owned());
    }
    let place = place_owner(input.get("to"))?;
    let key = require_key(format!("charge:collected:{place}:{asset_id}:{payment_id}"))?;
    Ok(Request {
        idempotency_key: key,
        module: module.to_owned(),
        reason: "charge.collected".to_owned(),
        meta: vec![
            ("userId".to_owned(), Json::str(user_id)),
            ("to".to_owned(), Json::str(place.clone())),
            ("paymentId".to_owned(), Json::str(payment_id)),
        ],
        entries: vec![
            receivable(module, user_id, asset_id, "debit", amount),
            Leg::available("treasury", &place, asset_id, "credit", amount),
        ],
    })
}

fn house_fees_account(module: &str, asset_id: &str) -> Json {
    available("house", &format!("fees:{module}"), asset_id)
}

fn rewards_engine(asset_id: &str) -> Json {
    available("house", "rewards-engine", asset_id)
}

fn require_positive(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be positive"));
    }
    Ok(())
}

fn scaled_text(amount: Amount) -> Json {
    Json::str(amount.scaled().to_string())
}

fn fits_sum(a: Amount, b: Amount) -> Result<Amount, String> {
    a.checked_add(b)
        .filter(|t| (-MAX_AMOUNT..=MAX_AMOUNT).contains(t))
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())
}

fn leg(account: Json, direction: &'static str, amount: Amount) -> Leg {
    Leg {
        account,
        direction,
        amount,
    }
}

fn fee_rate_bps(input: &Json) -> Option<u16> {
    let rate = input
        .get("rate")
        .and_then(|r| r.get("bps"))
        .cloned()
        .unwrap_or(Json::Null);
    match &rate {
        Json::Number(n) if n.fract() == 0.0 && (0.0..=10_000.0).contains(n) => {
            (0..=10_000_u16).find(|b| f64::from(*b) == *n)
        }
        _ => None,
    }
}

fn merchant_fee_earn(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("merchantFeeEarn", &why);
    let gross_amount = parse_amount(field(input, "grossAmount")).map_err(invalid)?;
    let module = field(input, "module");
    let merchant_id = field(input, "merchantId");
    let payment_id = field(input, "paymentId");
    let asset_id = field(input, "assetId");
    if gross_amount <= Amount::ZERO {
        return Err(invalid("the payment must be above zero".to_owned()));
    }
    let Some(bps) = fee_rate_bps(input) else {
        return Err(Failure::ledger(
            "ledger.merchant_fee_unset",
            format!(
                "Our fee on a payment to business {merchant_id} cannot be earned while the fee is blank. The fee is the owner's number; it has no default, so every fee is refused until it is set."
            ),
        ));
    };
    let fee = mul_ratio(gross_amount, i128::from(bps), 10_000, Rounding::Floor);
    if fee == Amount::ZERO {
        return Err(invalid(
            "our fee must be above zero; a payment with no fee posts nothing".to_owned(),
        ));
    }
    let idempotency_key =
        require_key(format!("merchant-fee:earned:{module}:{payment_id}")).map_err(invalid)?;
    Ok(Request {
        idempotency_key,
        module: module.to_owned(),
        reason: "merchant_fee.earned".to_owned(),
        meta: vec![
            ("merchantId".to_owned(), Json::str(merchant_id)),
            ("paymentId".to_owned(), Json::str(payment_id)),
            (
                "grossAmount".to_owned(),
                Json::str(format_amount(gross_amount)),
            ),
            ("rateBps".to_owned(), Json::int(i64::from(bps))),
        ],
        entries: vec![
            house_fees(module, asset_id, "debit", fee),
            receivable(module, merchant_id, asset_id, "credit", fee),
        ],
    })
}

fn partner_fee_earn(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("partnerFeeEarn", &why);
    let gross_amount = parse_amount(field(input, "grossAmount")).map_err(invalid)?;
    let partner_id = field(input, "partnerId");
    let module = field(input, "module");
    let payment_id = field(input, "paymentId");
    let asset_id = field(input, "assetId");
    if gross_amount <= Amount::ZERO {
        return Err(invalid("the payment must be above zero".to_owned()));
    }
    let Some(bps) = fee_rate_bps(input) else {
        return Err(Failure::ledger(
            "ledger.partner_fee_rate_unset",
            format!(
                "Our fee on a payment {partner_id} processed cannot be earned while the fee rate is unset. The rate is the owner's number; it has no default, so every fee is refused until it is set."
            ),
        ));
    };
    let fee = mul_ratio(gross_amount, i128::from(bps), 10_000, Rounding::Floor);
    if fee == Amount::ZERO {
        return Err(invalid(
            "our fee must be above zero; a payment with no fee posts nothing".to_owned(),
        ));
    }
    let idempotency_key =
        require_key(format!("partner-fee:earned:{partner_id}:{payment_id}")).map_err(invalid)?;
    Ok(Request {
        idempotency_key,
        module: module.to_owned(),
        reason: "partner_fee.earned".to_owned(),
        meta: vec![
            ("partnerId".to_owned(), Json::str(partner_id)),
            ("paymentId".to_owned(), Json::str(payment_id)),
            (
                "grossAmount".to_owned(),
                Json::str(format_amount(gross_amount)),
            ),
            ("rateBps".to_owned(), Json::int(i64::from(bps))),
        ],
        entries: vec![
            house_fees(module, asset_id, "debit", fee),
            leg(
                available(
                    "treasury",
                    &format!("partner-fee-receivable:{partner_id}"),
                    asset_id,
                ),
                "credit",
                fee,
            ),
        ],
    })
}

fn partner_share(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let partner_id = field(input, "partnerId");
    let module = field(input, "module");
    let payment_id = field(input, "paymentId");
    let asset_id = field(input, "assetId");
    require_positive("our part", amount)?;
    let back = named == "partnerShareReturn";
    let (done, number) = if back {
        ("returned", field(input, "refundId"))
    } else {
        ("earned", payment_id)
    };
    let owed = |direction| {
        leg(
            available(
                "treasury",
                &format!("partner-fee-receivable:{partner_id}"),
                asset_id,
            ),
            direction,
            amount,
        )
    };
    let mut meta = vec![
        ("partnerId".to_owned(), Json::str(partner_id)),
        ("paymentId".to_owned(), Json::str(payment_id)),
    ];
    if back {
        meta.push(("refundId".to_owned(), Json::str(number)));
    }
    Ok(Request {
        idempotency_key: require_key(format!("partner-share:{done}:{partner_id}:{number}"))?,
        module: module.to_owned(),
        reason: format!("partner_share.{done}"),
        meta,
        entries: if back {
            vec![
                owed("debit"),
                house_fees(module, asset_id, "credit", amount),
            ]
        } else {
            vec![
                house_fees(module, asset_id, "debit", amount),
                owed("credit"),
            ]
        },
    })
}

fn sweep_fees_to_rewards(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("fee sweep amount", amount)?;
    let window_id = field(input, "windowId");
    let source = field(input, "sourceModule");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("token.fee.sweep:{window_id}:{source}:{asset_id}"),
        module: "token".to_owned(),
        reason: "token.fee.swept".to_owned(),
        meta: vec![
            ("windowId".to_owned(), Json::str(window_id)),
            ("sourceModule".to_owned(), Json::str(source)),
        ],
        entries: vec![
            leg(house_fees_account(source, asset_id), "credit", amount),
            leg(rewards_engine(asset_id), "debit", amount),
        ],
    })
}

fn is_reward_key(s: &str) -> bool {
    let mut parts = s.split(':');
    let head = parts.next().unwrap_or("").as_bytes();
    let head_ok = head.first().is_some_and(u8::is_ascii_lowercase)
        && head
            .iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-');
    let mut segments = 0usize;
    let rest_ok = parts.all(|p| {
        segments += 1;
        !p.is_empty()
            && p.bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    });
    head_ok && segments > 0 && rest_ok
}

fn is_campaign_id(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok) && b.iter().skip(1).all(|c| ok(c) || matches!(c, b'_' | b'-'))
}

fn require_campaign_id(value: &str) -> Result<&str, String> {
    if !is_campaign_id(value) {
        return Err(
            "campaignId must be the stored campaign id (lowercase, no `:` or `.`)".to_owned(),
        );
    }
    Ok(value)
}

fn require_reward_id<'a>(value: &'a str, campaign_id: &str) -> Result<&'a str, String> {
    if !is_reward_key(value) {
        return Err("rewardId must be the decision record key (e.g. `campaign:<campaignId>:<accountId>:<task>`)".to_owned());
    }
    if value.split(':').nth(1) != Some(campaign_id) {
        return Err("rewardId must name the reward's own campaign".to_owned());
    }
    Ok(value)
}

fn require_reference<'a>(name: &str, value: &'a str) -> Result<&'a str, String> {
    let shaped = !value.is_empty()
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-');
    if value.encode_utf16().count() > 128 || !shaped {
        return Err(format!(
            "{name} must be the outside record's id (no spaces or colons, at most 128 characters)"
        ));
    }
    Ok(value)
}

fn above_zero(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be above zero"));
    }
    Ok(())
}

fn campaign_budget(campaign_id: &str) -> Json {
    available(
        "module",
        &format!("campaigns:budget:{campaign_id}"),
        REWARD_ASSET,
    )
}

fn reward_owed(reward_id: &str) -> Json {
    available(
        "module",
        &format!("campaigns:owed:{}", reward_id.replace(':', ".")),
        REWARD_ASSET,
    )
}

const REWARD_ASSET: &str = "USDC";

fn campaign_lock(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let reward_key = field(input, "rewardKey");
    if reward_key.encode_utf16().count() > KEY_MAX - "campaigns:forfeit:".len()
        || !is_reward_key(reward_key)
    {
        return Err("rewardKey must be the stored campaign reward key (e.g. `task:<campaignId>:<accountId>:once`)".to_owned());
    }
    let user_id = field(input, "userId");
    if !is_uuid(user_id) {
        return Err(
            "userId must be the customer id as stored (a lowercase UUID, no padding)".to_owned(),
        );
    }
    let asset_id = field(input, "assetId");
    if asset_id.is_empty() || asset_id.encode_utf16().count() > 16 || js_trim(asset_id) != asset_id
    {
        return Err(
            "assetId must be the stored asset id (not blank, no padding, at most 16 characters)"
                .to_owned(),
        );
    }
    let (label, key, reason) = match named {
        "campaignRewardLock" => ("locked reward amount", "lock", "campaigns.reward.locked"),
        _ => (
            "locked reward forfeit amount",
            "forfeit",
            "campaigns.reward.forfeited",
        ),
    };
    require_positive(label, amount)?;
    let pot = available(
        "module",
        &format!("campaigns:lock:{}", reward_key.replace(':', ".")),
        asset_id,
    );
    let entries = match key {
        "lock" => vec![
            leg(rewards_engine(asset_id), "credit", amount),
            leg(pot, "debit", amount),
        ],
        _ => vec![
            leg(pot, "credit", amount),
            leg(rewards_engine(asset_id), "debit", amount),
        ],
    };
    Ok(Request {
        idempotency_key: format!("campaigns:{key}:{reward_key}"),
        module: "campaigns".to_owned(),
        reason: reason.to_owned(),
        meta: vec![
            ("rewardKey".to_owned(), Json::str(reward_key)),
            ("userId".to_owned(), Json::str(user_id)),
        ],
        entries,
    })
}

fn campaign_budget_fund(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let campaign_id = require_campaign_id(field(input, "campaignId"))?;
    let decision_id = require_reference("decisionId", field(input, "decisionId"))?;
    above_zero("campaign budget amount", amount)?;
    Ok(Request {
        idempotency_key: require_key(format!("campaigns:budget-fund:{campaign_id}:{decision_id}"))?,
        module: "campaigns".to_owned(),
        reason: "campaigns.budget.funded".to_owned(),
        meta: vec![
            ("campaignId".to_owned(), Json::str(campaign_id)),
            ("decisionId".to_owned(), Json::str(decision_id)),
        ],
        entries: vec![
            leg(rewards_engine(REWARD_ASSET), "credit", amount),
            leg(campaign_budget(campaign_id), "debit", amount),
        ],
    })
}

fn ceiling_half(input: &Json, name: &str) -> Result<Option<Amount>, String> {
    match input.get("ceiling").and_then(|c| c.get(name)) {
        Some(Json::String(s)) => parse_amount(s).map(Some),
        _ => Ok(None),
    }
}

fn reward_owe(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("rewardOwe", &why);
    let amount = parse_amount(field(input, "amount")).map_err(invalid)?;
    let so_far = |k: &str| match input.get("owedSoFar").and_then(|o| o.get(k)) {
        Some(Json::String(s)) => parse_amount(s),
        _ => parse_amount(""),
    };
    let campaign_so_far = so_far("campaign").map_err(invalid)?;
    let total_so_far = so_far("total").map_err(invalid)?;
    let campaign_would = fits_sum(campaign_so_far, amount).map_err(invalid)?;
    let total_would = fits_sum(total_so_far, amount).map_err(invalid)?;
    let per_campaign = ceiling_half(input, "perCampaign").map_err(invalid)?;
    let total = ceiling_half(input, "total").map_err(invalid)?;

    let campaign_id = require_campaign_id(field(input, "campaignId")).map_err(invalid)?;
    let reward_id = require_reward_id(field(input, "rewardId"), campaign_id).map_err(invalid)?;
    let user_id = field(input, "userId");
    if !is_uuid(user_id) {
        return Err(invalid(
            "userId must be the customer id as stored (a lowercase UUID)".to_owned(),
        ));
    }
    above_zero("reward owed amount", amount).map_err(invalid)?;
    let (Some(per_campaign), Some(total)) = (per_campaign, total) else {
        let missing: Vec<&str> = [("perCampaign", per_campaign), ("total", total)]
            .iter()
            .filter(|(_, v)| v.is_none())
            .map(|(n, _)| *n)
            .collect();
        return Err(Failure::ledger(
            "ledger.reward_ceiling_unset",
            format!(
                "A reward cannot be owed while the reward ceiling is unset ({}). The ceiling is the owner's number; it has no default, so every reward is refused until it is set.",
                missing.join(", ")
            ),
        ));
    };
    if campaign_so_far > total_so_far {
        return Err(invalid(
            "one campaign cannot owe more than all campaigns' total".to_owned(),
        ));
    }
    let exceeded = |which: &str, ceiling: Amount, would: Amount| {
        Failure::ledger(
            "ledger.reward_ceiling_exceeded",
            format!(
                "Owing this reward would take the {which} rewards owed to {}, past the ceiling of {}.",
                format_amount(would),
                format_amount(ceiling)
            ),
        )
    };
    if campaign_would > per_campaign {
        return Err(exceeded("campaign's", per_campaign, campaign_would));
    }
    if total_would > total {
        return Err(exceeded("total", total, total_would));
    }
    Ok(Request {
        idempotency_key: require_key(format!("campaigns:owe:{reward_id}")).map_err(invalid)?,
        module: "campaigns".to_owned(),
        reason: "campaigns.reward.owed".to_owned(),
        meta: vec![
            ("campaignId".to_owned(), Json::str(campaign_id)),
            ("rewardId".to_owned(), Json::str(reward_id)),
            ("userId".to_owned(), Json::str(user_id)),
            ("kind".to_owned(), Json::str(field(input, "kind"))),
        ],
        entries: vec![
            leg(campaign_budget(campaign_id), "credit", amount),
            leg(reward_owed(reward_id), "debit", amount),
        ],
    })
}

fn reward_pay_out(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let reward_id = field(input, "rewardId");
    if !is_reward_key(reward_id) {
        return Err("rewardId must be the decision record key".to_owned());
    }
    let chain_tx = require_reference("chainTx", field(input, "chainTx"))?;
    let to_wallet = field(input, "toWallet");
    above_zero("reward payment amount", amount)?;
    let place = place_owner(input.get("from"))?;
    Ok(Request {
        idempotency_key: require_key(format!("campaigns:reward-paid:{chain_tx}"))?,
        module: "campaigns".to_owned(),
        reason: "campaigns.reward.paid_out".to_owned(),
        meta: vec![
            ("rewardId".to_owned(), Json::str(reward_id)),
            ("from".to_owned(), Json::str(place.clone())),
            ("toWallet".to_owned(), Json::str(to_wallet)),
            ("chainTx".to_owned(), Json::str(chain_tx)),
        ],
        entries: vec![
            leg(reward_owed(reward_id), "credit", amount),
            leg(available("treasury", &place, REWARD_ASSET), "debit", amount),
        ],
    })
}

fn reward_reclaim(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let campaign_id = require_campaign_id(field(input, "campaignId"))?;
    let reward_id = require_reward_id(field(input, "rewardId"), campaign_id)?;
    let case_id = require_reference("caseId", field(input, "caseId"))?;
    above_zero("reward reclaim amount", amount)?;
    let whole = format!("campaigns:reclaim:{reward_id}");
    let key = if whole.encode_utf16().count() <= KEY_MAX {
        whole
    } else {
        let digest: String = <sha2::Sha256 as sha2::Digest>::digest(reward_id.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        format!("campaigns:reclaim:h-{digest}")
    };
    Ok(Request {
        idempotency_key: key,
        module: "campaigns".to_owned(),
        reason: "campaigns.reward.reclaimed".to_owned(),
        meta: vec![
            ("campaignId".to_owned(), Json::str(campaign_id)),
            ("rewardId".to_owned(), Json::str(reward_id)),
            ("caseId".to_owned(), Json::str(case_id)),
        ],
        entries: vec![
            leg(reward_owed(reward_id), "credit", amount),
            leg(rewards_engine(REWARD_ASSET), "debit", amount),
        ],
    })
}

fn builder_fee_amount(label: &str, amount: Amount) -> Result<(), String> {
    if amount <= Amount::ZERO {
        return Err(format!(
            "{label} must be above zero; a fill with no builder fee posts nothing"
        ));
    }
    Ok(())
}

fn builder_fee(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let venue_id = field(input, "venueId");
    let asset_id = field(input, "assetId");
    let receivable = available(
        "treasury",
        &format!("venue-builder-fee:{venue_id}"),
        asset_id,
    );
    if named == "builderFeeReceive" {
        let claim_id = field(input, "claimId");
        require_asset(asset_id)?;
        builder_fee_amount("builder fee claim", amount)?;
        return Ok(Request {
            idempotency_key: format!("builder-fee-payout:{venue_id}:{claim_id}"),
            module: "trade".to_owned(),
            reason: "trade.builder_fee.received".to_owned(),
            meta: vec![
                ("venueId".to_owned(), Json::str(venue_id)),
                ("claimId".to_owned(), Json::str(claim_id)),
            ],
            entries: vec![
                leg(receivable, "debit", amount),
                leg(
                    available(
                        "treasury",
                        &format!("venue-builder-account:{venue_id}"),
                        asset_id,
                    ),
                    "credit",
                    amount,
                ),
            ],
        });
    }
    let venue_account = field(input, "venueAccount");
    let fill_id = field(input, "fillId");
    let user_id = field(input, "userId");
    require_asset(asset_id)?;
    builder_fee_amount("builder fee", amount)?;
    if js_trim(user_id).is_empty() {
        return Err("userId is required".to_owned());
    }
    Ok(Request {
        idempotency_key: format!("builder-fee:{venue_id}:{venue_account}:{fill_id}"),
        module: "trade".to_owned(),
        reason: "trade.builder_fee.earned".to_owned(),
        meta: vec![
            ("venueId".to_owned(), Json::str(venue_id)),
            ("venueAccount".to_owned(), Json::str(venue_account)),
            ("fillId".to_owned(), Json::str(fill_id)),
            ("userId".to_owned(), Json::str(user_id)),
        ],
        entries: vec![
            house_fees("builder", asset_id, "debit", amount),
            leg(receivable, "credit", amount),
        ],
    })
}

fn own_funds_move(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let sent = match input.get("costs") {
        Some(Json::Array(items)) => items.as_slice(),
        _ => &[],
    };
    let mut costs = Vec::with_capacity(sent.len());
    for cost in sent {
        costs.push((
            field(cost, "kind"),
            field(cost, "paidTo"),
            parse_amount(field(cost, "amount"))?,
        ));
    }
    costs
        .iter()
        .try_fold(amount, |t, (_, _, a)| fits_sum(t, *a))?;
    let asset_id = field(input, "assetId");
    require_asset(asset_id)?;
    if amount <= Amount::ZERO {
        return Err("an own-funds move must be above zero".to_owned());
    }
    let reference = field(input, "reference");
    let from = place_owner(input.get("from"))?;
    let to = place_owner(input.get("to"))?;
    if from == to {
        return Err("an own-funds move needs two different places".to_owned());
    }
    let mut seen: Vec<String> = Vec::with_capacity(costs.len());
    let mut cost_total = Amount::ZERO;
    let mut cost_legs = Vec::with_capacity(costs.len());
    let mut cost_meta = Vec::with_capacity(costs.len());
    for (kind, paid_to, cost) in &costs {
        if *cost <= Amount::ZERO {
            return Err("a cost must be above zero; leave out one that is zero".to_owned());
        }
        let name = format!("{kind}:{paid_to}");
        if seen.contains(&name) {
            return Err(format!("a move names each cost once ({name} twice)"));
        }
        seen.push(name);
        cost_total = fits_sum(cost_total, *cost)?;
        cost_legs.push(leg(
            available(
                "treasury",
                &format!("own-funds-cost:{kind}:{paid_to}"),
                asset_id,
            ),
            "credit",
            *cost,
        ));
        cost_meta.push(Json::obj([
            ("kind", Json::str(*kind)),
            ("paidTo", Json::str(*paid_to)),
            ("amount", scaled_text(*cost)),
        ]));
    }
    let mut entries = vec![
        leg(
            available("treasury", &from, asset_id),
            "debit",
            fits_sum(amount, cost_total)?,
        ),
        leg(available("treasury", &to, asset_id), "credit", amount),
    ];
    entries.extend(cost_legs);
    let mut meta = vec![
        ("from".to_owned(), Json::str(from.clone())),
        ("to".to_owned(), Json::str(to)),
        ("reference".to_owned(), Json::str(reference)),
    ];
    if !cost_meta.is_empty() {
        meta.push(("costs".to_owned(), Json::Array(cost_meta)));
    }
    Ok(Request {
        idempotency_key: format!("own-funds-move:{from}:{asset_id}:{reference}"),
        module: "treasury".to_owned(),
        reason: "treasury.own_funds.moved".to_owned(),
        meta,
        entries,
    })
}

fn fee_share_budget(venue_id: &str, asset_id: &str) -> Json {
    available(
        "module",
        &format!("trade:fee-share-budget:{venue_id}"),
        asset_id,
    )
}

fn fee_share_positive(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be above zero"));
    }
    Ok(())
}

fn fee_share_budget_fund(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("feeShareBudgetFund", &why);
    let claim_amount = parse_amount(field(input, "claimAmount")).map_err(invalid)?;
    let amount = parse_amount(field(input, "amount")).map_err(invalid)?;
    let venue_id = field(input, "venueId");
    let claim_id = field(input, "claimId");
    let asset_id = field(input, "assetId");
    require_asset(asset_id).map_err(invalid)?;
    fee_share_positive("claimAmount", claim_amount).map_err(invalid)?;
    fee_share_positive("fee share budget amount", amount).map_err(invalid)?;
    if amount > claim_amount {
        return Err(Failure::ledger(
            "ledger.fee_share_over_claim",
            format!(
                "Setting aside {} for fee shares is more than the {} this claim collected.",
                format_amount(amount),
                format_amount(claim_amount)
            ),
        ));
    }
    Ok(Request {
        idempotency_key: require_key(format!("fee-share:budget-fund:{venue_id}:{claim_id}"))
            .map_err(invalid)?,
        module: "trade".to_owned(),
        reason: "trade.fee_share.budget_funded".to_owned(),
        meta: vec![
            ("venueId".to_owned(), Json::str(venue_id)),
            ("claimId".to_owned(), Json::str(claim_id)),
            (
                "claimKey".to_owned(),
                Json::str(format!("builder-fee-payout:{venue_id}:{claim_id}")),
            ),
            (
                "claimAmount".to_owned(),
                Json::str(format_amount(claim_amount)),
            ),
        ],
        entries: vec![
            house_fees("builder", asset_id, "credit", amount),
            leg(fee_share_budget(venue_id, asset_id), "debit", amount),
        ],
    })
}

fn fee_share_owe(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("feeShareOwe", &why);
    let amount = parse_amount(field(input, "amount")).map_err(invalid)?;
    let shared_so_far = parse_amount(field(input, "sharedSoFarOnFill")).map_err(invalid)?;
    let would_share = fits_sum(shared_so_far, amount).map_err(invalid)?;
    let fee_earned = parse_amount(field(input, "feeEarned")).map_err(invalid)?;
    let venue_id = field(input, "venueId");
    let venue_account = field(input, "venueAccount");
    let fill_id = field(input, "fillId");
    let recipient = input.get("recipient").unwrap_or(&Json::Null);
    let kind = field(recipient, "kind");
    let user_id = field(recipient, "userId");
    let asset_id = field(input, "assetId");
    require_asset(asset_id).map_err(invalid)?;
    fee_share_positive("feeEarned", fee_earned).map_err(invalid)?;
    fee_share_positive("fee share amount", amount).map_err(invalid)?;
    let rate = input
        .get("rate")
        .and_then(|r| r.get("bps"))
        .cloned()
        .unwrap_or(Json::Null);
    let bps = match &rate {
        Json::Number(n) if n.fract() == 0.0 && (0.0..=10_000.0).contains(n) => {
            (0..=10_000_i128).find(|b| (*b as f64) == *n)
        }
        _ => None,
    };
    let Some(bps) = bps else {
        if matches!(rate, Json::Null) {
            return Err(Failure::ledger(
                "ledger.fee_share_rate_unset",
                "A fee share cannot be owed while its rate is unset. The rate is the owner's number; it has no default, so every fee share is refused until it is set.".to_owned(),
            ));
        }
        return Err(invalid(
            "the share rate must be whole basis points from 0 to 10000".to_owned(),
        ));
    };
    let exceeded = |which: &str, limit: Amount, would: Amount| {
        Failure::ledger(
            "ledger.fee_share_exceeded",
            format!(
                "This fee share would owe {}, past the {which} of {}.",
                format_amount(would),
                format_amount(limit)
            ),
        )
    };
    let at_rate = mul_ratio(fee_earned, bps, 10_000, Rounding::Floor);
    if amount > at_rate {
        return Err(exceeded("rate's share of the fill's fee", at_rate, amount));
    }
    if would_share > fee_earned {
        return Err(exceeded("fill's fee", fee_earned, would_share));
    }
    let earn_key = format!("builder-fee:{venue_id}:{venue_account}:{fill_id}");
    Ok(Request {
        idempotency_key: require_key(format!("fee-share:{earn_key}:{kind}:{user_id}"))
            .map_err(invalid)?,
        module: "trade".to_owned(),
        reason: "trade.fee_share.owed".to_owned(),
        meta: vec![
            ("venueId".to_owned(), Json::str(venue_id)),
            ("earnKey".to_owned(), Json::str(earn_key)),
            ("recipientKind".to_owned(), Json::str(kind)),
            ("userId".to_owned(), Json::str(user_id)),
            ("rateBps".to_owned(), rate.clone()),
            ("feeEarned".to_owned(), Json::str(format_amount(fee_earned))),
        ],
        entries: vec![
            leg(fee_share_budget(venue_id, asset_id), "credit", amount),
            leg(
                available(
                    "module",
                    &format!("trade:fee-share-owed:{kind}.{user_id}"),
                    asset_id,
                ),
                "debit",
                amount,
            ),
        ],
    })
}
