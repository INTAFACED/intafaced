//! The `post-recipe` slice: `POST /trpc/postRecipe`, as `s2s-http.ts` `handleS2sPostRecipe` runs it. The caller names a
//! recipe and gives its business inputs; the ledger builds the post itself and books it through the same pipeline as
//! `post` ([`super::post`]: the caller binding, the recipe gate, the binding checks, the custody switch, the engine).
//!
//! In order, nothing read or booked before the last step:
//! 1. the recipe is one the door posts ([`NAMES`], `isPostRecipeName`), else `ledger.recipe_unknown`;
//! 2. a proven caller holds a grant for that recipe (`grantFor`), else `ledger.caller_forbidden`;
//! 3. the body parses with the record's input (`LEDGER_POST_RECIPE.input`, recorded as `postRecipe` in
//!    `door/schemas.json`), and the recipe takes the inputs, else `ledger.recipe_input_invalid` (`postRecipeRequest`);
//! 4. the grant's module is the post's, else `ledger.caller_forbidden`;
//! 5. the post parses with `post`'s own input (`postRequestSchema.parse(ledgerPostWire(request))`), then is booked;
//! 6. the reply is checked against the record's output (`postRecipeReply`); a reply that breaks it is the ledger's
//!    fault, a 500.
//!
//! The legs are `packages/ledger-client/src/recipes/academy-purchase.ts`'s, `charge.ts`'s (`chargeEarn`,
//! `chargeCollect`), `recipes/index.ts` `feeCharge`'s (its asset mode), `bank.ts` `bankTransfer`'s and its earn
//! recipes' (`earnDeposit`, `earnWithdraw`, `earnPoolFund`, `earnInterest`), its business approvals and payroll,
//! `pay-received-hold.ts`'s, `loans.ts`'s, and `recipes/index.ts`'s `deposit`, `withdrawHold`, `withdrawSettle`,
//! `withdrawReverse`, `rewardPay` and `sweepFeesToRewards` (svc-bank's ramps, card holds and cashback), and
//! `chargeback.ts`'s (svc-pay's chargebacks: the debit, the insurance fund's cover, a won representment and its repayment),
//! `conversion.ts`'s (svc-pay's FX conversions: clearing holds, releases, booked fills, under-minimum reversals and late fills),
//! `merchant-fee.ts`'s, `partner-fee.ts`'s and `recipes/index.ts`'s `paymentCapture`, `paymentRefund` and
//! `paymentRefundReverse` (svc-pay's payment capture, outside-custody fees and refunds), and `merchantSettlement`,
//! `merchantProceedsPayoutHold`, `merchantProceedsPayoutSettle`, `merchantProceedsPayoutReverse` and
//! `withdrawReturned` (svc-pay's settlements, merchant proceeds payouts and returned withdrawals), and
//! `staff-hold.ts`'s (svc-ops' staff holds), and `recipes/index.ts`'s `stake`, `unstake`, `burn` and `mintEmission`
//! (svc-token's staking, buyback burn and emission), and `campaign-lock.ts`'s and `reward-owed.ts`'s (svc-campaigns'
//! locked rewards and the launch path's budget, Owe, Pay and reclaim), and `recipes/index.ts`'s `escrowLock`,
//! `escrowRelease` and `escrowRefund` (svc-p2p's escrow, with no dispute ruling), and `market.ts`'s `marketPurchase` and
//! `market-escrow.ts`'s `marketPurchaseHold`, `marketPurchaseRefund` and `marketPurchaseRelease` (svc-market's purchases),
//! and `builder-fee.ts`'s `builderFeeEarn` and `builderFeeReceive` and `own-funds.ts`'s `ownFundsMove` (svc-trade's
//! builder fees and own-funds sweep), and `fee-share-owed.ts`'s `feeShareBudgetFund` and `feeShareOwe` (svc-trade's copy
//! fee share on a venue copy), and `recipes/index.ts`'s `orderHold`, `marketMakerOrderHold`,
//! `marketMakerOrderHoldRelease` and `marketMakerMakerFill` (svc-trade's house-maker quotes: OTC and the seed book) and
//! `orderHoldRelease` (Convert's release of the customer's hold when the house cannot cover its side), and
//! `futuresInsuranceTopup` (svc-trade's operator top-up of the futures insurance fund from its trade fees), and
//! `futuresRealizeProfit` (svc-trade's futures payout: a winner paid from the clearing pot), and `futuresRealizeLoss` and
//! `futuresMarginRelease` (svc-trade's futures close legs: a loss into the clearing pot and the margin pot's release), and
//! `futuresMarginLock`, `futuresMarginAdd`, `futuresOrderMarginHold`, `futuresOrderMarginRelease` and
//! `futuresOrderMarginApply` (svc-trade's futures margin: a position's lock and top-ups, an order's hold, fill and release),
//! and `futuresFundingPay` (svc-trade's funding: one period's payment from a payer position's pot to a payee's available),
//! and `buyback.ts`'s `buybackOrderHold` and `buybackOrderHoldRelease` (the token buyback's hold and its release),
//! `tradeFill`, `tradeFillMakerRebate` and `buybackTakerFill` (svc-trade's spot fills: two customers matched, the maker's
//! rebate, and the token buyback taking a resting ask), and a call's `attribution` (the session and API key ids written
//! into the post's meta; on a fill, the maker's and the taker's), held to them case for case by `tests/post_recipe_parity.rs` (what the TypeScript door hands its ledger for each recorded body and
//! caller).

use service_kit::json::Json;
use service_kit::money::{
    Amount, MAX_AMOUNT, Rounding, format_amount, is_js_whitespace, mul_ratio, parse_amount,
    parse_unbounded_amount,
};
use service_kit::schema::{Outcome as Parsed, Value, js_trim};

use crate::db::Store;
use crate::errors::{self, Failure};
use crate::posting::Posting;
use crate::posting::gate::{Caller, grant_for};

/// `POST_RECIPE_NAMES`: the recipes the door posts, in the record's order.
pub const NAMES: [&str; 96] = [
    "academyPurchase",
    "academyPurchaseRefund",
    "feeCharge",
    "chargeEarn",
    "chargeCollect",
    "bankTransfer",
    "payReceivedHold",
    "payReceivedRelease",
    "payReceivedReturn",
    "earnDeposit",
    "earnWithdraw",
    "earnPoolFund",
    "earnInterest",
    "loanCollateralLock",
    "loanCollateralRelease",
    "loanDraw",
    "loanRepay",
    "loanReserveFund",
    "loanLiquidate",
    "loanBadDebt",
    "businessApprovalHold",
    "businessApprovalRelease",
    "businessApprovalSettle",
    "businessPayroll",
    "deposit",
    "withdrawHold",
    "withdrawSettle",
    "withdrawReverse",
    "rewardPay",
    "sweepFeesToRewards",
    "staffHoldPlace",
    "staffHoldRelease",
    "staffHoldConfirm",
    "stake",
    "unstake",
    "burn",
    "mintEmission",
    "campaignRewardLock",
    "campaignRewardUnlock",
    "campaignRewardForfeit",
    "campaignBudgetFund",
    "rewardOwe",
    "rewardPayOut",
    "rewardReclaim",
    "escrowLock",
    "escrowRelease",
    "escrowRefund",
    "marketPurchase",
    "marketPurchaseHold",
    "marketPurchaseRefund",
    "marketPurchaseRelease",
    "builderFeeEarn",
    "builderFeeReceive",
    "ownFundsMove",
    "feeShareBudgetFund",
    "feeShareOwe",
    "orderHold",
    "orderHoldRelease",
    "marketMakerOrderHold",
    "marketMakerOrderHoldRelease",
    "marketMakerMakerFill",
    "futuresInsuranceTopup",
    "futuresRealizeProfit",
    "futuresRealizeLoss",
    "futuresMarginRelease",
    "futuresMarginLock",
    "futuresMarginAdd",
    "futuresOrderMarginHold",
    "futuresOrderMarginRelease",
    "futuresOrderMarginApply",
    "futuresFundingPay",
    "buybackOrderHold",
    "buybackOrderHoldRelease",
    "tradeFill",
    "tradeFillMakerRebate",
    "buybackTakerFill",
    "depositReverse",
    "chargebackOpen",
    "chargebackShortfall",
    "chargebackWon",
    "chargebackShortfallRecovered",
    "fxConversionHold",
    "fxConversionRelease",
    "fxConversion",
    "fxConversionReverse",
    "fxConversionLateFill",
    "paymentCapture",
    "merchantFeeEarn",
    "partnerFeeEarn",
    "paymentRefund",
    "paymentRefundReverse",
    "merchantSettlement",
    "merchantProceedsPayoutHold",
    "merchantProceedsPayoutSettle",
    "merchantProceedsPayoutReverse",
    "withdrawReturned",
];

/// `ACADEMY_PURCHASE_MODULE`.
const ACADEMY: &str = "academy";
/// `KEY_MAX`.
const KEY_MAX: usize = 200;

/// The post a call books, as `post`'s input parsed it, and what the receipt names beside the booking.
#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    /// `postRequestSchema.parse(ledgerPostWire(request))`.
    pub post: Json,
    pub idempotency_key: String,
    pub module: String,
    pub reason: String,
}

/// `postRecipeRequest`'s refusal of inputs the record or the recipe refuses.
fn input_invalid(named: &str, why: &str) -> Failure {
    Failure::ledger(errors::POST_RECIPE_INPUT_INVALID, format!("{named}: {why}"))
}

/// `issue.path.join('.')`: strings as they are, numbers as JavaScript writes them.
fn joined(path: &[Json]) -> String {
    path.iter()
        .map(|p| match p {
            Json::String(s) => s.clone(),
            other => other.compact(),
        })
        .collect::<Vec<_>>()
        .join(".")
}

/// `handleS2sPostRecipe` up to `postChecked`: the post the door books for this caller and body (`None` is an absent
/// body), or the refusal it answers. Reads nothing.
pub fn prepare(caller: Option<&Caller>, body: Option<&Json>) -> Result<Prepared, Failure> {
    // `isRecord(body) ? body.recipe : undefined`, then `isPostRecipeName`.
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
    // Before the inputs are even read: a caller learns nothing about a recipe it may not post.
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
    // `rewardOwe`, `feeShareBudgetFund`, `feeShareOwe`, `merchantFeeEarn` and `partnerFeeEarn` refuse with their own
    // codes as well as the caller's inputs.
    let request = match named {
        "rewardOwe" => reward_owe(&fields)?,
        "feeShareBudgetFund" => fee_share_budget_fund(&fields)?,
        "feeShareOwe" => fee_share_owe(&fields)?,
        "merchantFeeEarn" => merchant_fee_earn(&fields)?,
        "partnerFeeEarn" => partner_fee_earn(&fields)?,
        _ => build(named, &fields).map_err(|why| input_invalid(named, &why))?,
    };
    let request = attributed(request, input.get("attribution"));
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

/// `postRecipeRequest`'s stamp: a call's `attribution` (the record took a session id, an API key id or both, the other
/// null) written into the built post's meta as `{ ...meta, sessionId, apiKeyId }`; on a fill (`{ maker, taker }`, one
/// such stamp each) as `{ ...meta, makerSessionId, makerApiKeyId, takerSessionId, takerApiKeyId }`. A key the recipe
/// already wrote is kept in its place. Nothing else of the post changes.
fn attributed(mut request: Request, attribution: Option<&Json>) -> Request {
    let Some(stamp @ Json::Object(_)) = attribution else {
        return request;
    };
    let id = |side: Option<&Json>, key: &str| {
        side.and_then(|s| s.get(key)).cloned().unwrap_or(Json::Null)
    };
    let written: Vec<(&str, Json)> = match (stamp.get("maker"), stamp.get("taker")) {
        (Some(maker), Some(taker)) => vec![
            ("makerSessionId", id(Some(maker), "sessionId")),
            ("makerApiKeyId", id(Some(maker), "apiKeyId")),
            ("takerSessionId", id(Some(taker), "sessionId")),
            ("takerApiKeyId", id(Some(taker), "apiKeyId")),
        ],
        _ => vec![
            ("sessionId", id(Some(stamp), "sessionId")),
            ("apiKeyId", id(Some(stamp), "apiKeyId")),
        ],
    };
    for (key, value) in written {
        match request.meta.iter_mut().find(|(k, _)| k == key) {
            Some((_, at)) => *at = value,
            None => request.meta.push((key.to_owned(), value)),
        }
    }
    request
}

/// `handleS2sPostRecipe`: the post booked through `post`'s pipeline, and the receipt the record names.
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
    // The ledger's own reply breaking its record is this service's fault: never a 400 that blames the caller.
    match crate::door::parse("postRecipeReply", Value::from_json(&Json::Object(reply))) {
        Ok(Parsed::Ok(checked)) => checked.to_json().ok_or(Failure::Fault),
        _ => Err(Failure::Fault),
    }
}

// ── The recipes on the door (`academy-purchase.ts`) ────────────────────────────────────────────────────────────────

/// One leg of a post, before it is written for the wire: its account as the recipe names it.
struct Leg {
    account: Json,
    direction: &'static str,
    amount: Amount,
}

/// An available account (`AccountRef` with no purpose).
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

/// A recipe's `PostRequest`.
struct Request {
    idempotency_key: String,
    module: String,
    reason: String,
    meta: Vec<(String, Json)>,
    entries: Vec<Leg>,
}

impl Request {
    /// `ledgerPostWire(request)`.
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

/// `RECIPE_DOORS[named].run(input)`: the inputs as the record parsed them, `n` and `amount` made the recipe's numbers,
/// then the recipe. The error is the refusal's message (`InvalidEntryError`'s or `MoneyError`'s).
fn build(named: &str, input: &Json) -> Result<Request, String> {
    let text = |k: &str| match input.get(k) {
        Some(Json::String(s)) => s.as_str(),
        _ => "",
    };
    match named {
        "feeCharge" => return fee_charge(input),
        "chargeEarn" => return charge_earn(input),
        "chargeCollect" => return charge_collect(input),
        "bankTransfer" => return bank_transfer(input),
        "payReceivedHold" | "payReceivedRelease" | "payReceivedReturn" => {
            return received_hold(named, input);
        }
        "earnDeposit" | "earnWithdraw" => return earn_position(named, input),
        "earnPoolFund" => return earn_pool_fund(input),
        "earnInterest" => return earn_interest(input),
        "loanCollateralLock" | "loanCollateralRelease" => return loan_collateral(named, input),
        "loanDraw" => return loan_draw(input),
        "loanRepay" => return loan_repay(input),
        "loanReserveFund" => return loan_reserve_fund(input),
        "loanLiquidate" => return loan_liquidate(input),
        "loanBadDebt" => return loan_bad_debt(input),
        "businessApprovalHold" | "businessApprovalRelease" | "businessApprovalSettle" => {
            return business_approval(named, input);
        }
        "businessPayroll" => return business_payroll(input),
        "deposit" => return deposit(input),
        "depositReverse" => return deposit_reverse(input),
        "withdrawHold" | "withdrawSettle" | "withdrawReverse" => return withdraw(named, input),
        "chargebackOpen" | "chargebackWon" => return chargeback(named, input),
        "chargebackShortfall" | "chargebackShortfallRecovered" => {
            return chargeback_shortfall(named, input);
        }
        "fxConversionHold" | "fxConversionRelease" => return fx_conversion_hold(named, input),
        "fxConversion" | "fxConversionReverse" | "fxConversionLateFill" => {
            return fx_conversion(named, input);
        }
        "paymentCapture" => return payment_capture(input),
        "paymentRefund" | "paymentRefundReverse" => return payment_refund(named, input),
        "merchantSettlement" => return merchant_settlement(input),
        "merchantProceedsPayoutHold"
        | "merchantProceedsPayoutSettle"
        | "merchantProceedsPayoutReverse" => return merchant_proceeds_payout(named, input),
        "withdrawReturned" => return withdraw_returned(input),
        "rewardPay" => return reward_pay(input),
        "sweepFeesToRewards" => return sweep_fees_to_rewards(input),
        "staffHoldPlace" | "staffHoldRelease" | "staffHoldConfirm" => {
            return staff_hold(named, input);
        }
        "stake" | "unstake" => return token_stake(named, input),
        "burn" => return token_burn(input),
        "mintEmission" => return token_mint(input),
        "campaignRewardLock" | "campaignRewardUnlock" | "campaignRewardForfeit" => {
            return campaign_lock(named, input);
        }
        "campaignBudgetFund" => return campaign_budget_fund(input),
        "rewardPayOut" => return reward_pay_out(input),
        "rewardReclaim" => return reward_reclaim(input),
        "escrowLock" | "escrowRelease" | "escrowRefund" => return escrow(named, input),
        "marketPurchase" => return market_purchase(input),
        "marketPurchaseHold" | "marketPurchaseRefund" | "marketPurchaseRelease" => {
            return market_held(named, input);
        }
        "builderFeeEarn" | "builderFeeReceive" => return builder_fee(named, input),
        "ownFundsMove" => return own_funds_move(input),
        "orderHold" | "orderHoldRelease" => return order_hold(named, input),
        "buybackOrderHold" | "buybackOrderHoldRelease" => {
            return buyback_order_hold(named, input);
        }
        "marketMakerOrderHold" | "marketMakerOrderHoldRelease" => {
            return market_maker_order_hold(named, input);
        }
        "marketMakerMakerFill" => return market_maker_maker_fill(input),
        "tradeFill" => return trade_fill(input),
        "tradeFillMakerRebate" => return trade_fill_maker_rebate(input),
        "buybackTakerFill" => return buyback_taker_fill(input),
        "futuresInsuranceTopup" => return futures_insurance_topup(input),
        "futuresRealizeProfit" => return futures_realize_profit(input),
        "futuresRealizeLoss" => return futures_realize_loss(input),
        "futuresMarginRelease" => return futures_margin_release(input),
        "futuresMarginLock" | "futuresMarginAdd" => return futures_margin_lock(named, input),
        "futuresOrderMarginHold" | "futuresOrderMarginRelease" => {
            return futures_order_margin_hold(named, input);
        }
        "futuresOrderMarginApply" => return futures_order_margin_apply(input),
        "futuresFundingPay" => return futures_funding_pay(input),
        _ => {}
    }
    // `parseAmount(i.amount)` runs before the recipe, so a figure the book cannot hold is refused first.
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

/// `UUID_OWNER_ID_PATTERN`: a lowercase canonical UUID.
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

/// `own-funds.ts` `PLACE_ID`.
fn is_place_id(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok)
        && b.iter()
            .skip(1)
            .all(|c| ok(c) || matches!(c, b':' | b'_' | b'-'))
}

/// `ownFundsPlaceAccount(place, assetId)`: the treasury account a place names, by its owner id.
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
    // Each of the three is an own-funds place (`isOwnFundsPlace`), so the TypeScript's second check never refuses.
    Ok(format!("{prefix}{id}"))
}

/// `academyPurchase` (`refund` false) and `academyPurchaseRefund`: the purchase puts academy revenue up and records the
/// money now ours at the place; the refund is its exact reverse, keyed on the same purchase.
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
    // `n` reached here as the record's whole number from one (`BigInt(i.n)`), written back as it came.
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
            // Revenue comes back down (refused below zero); the place comes back toward zero (refused above what it
            // holds of ours).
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

// ── svc-agents' usage charge (`charge.ts`, `recipes/index.ts` `feeCharge`) ─────────────────────────────────────────

/// A string field of the parsed inputs, or empty.
fn field<'a>(input: &'a Json, k: &str) -> &'a str {
    match input.get(k) {
        Some(Json::String(s)) => s.as_str(),
        _ => "",
    }
}

/// `charge.ts` `MODULE_ID`.
fn is_module(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok) && b.iter().skip(1).all(|c| ok(c) || matches!(c, b'_' | b'-'))
}

/// `charge.ts` `REF`: no whitespace, no `:`.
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

/// `chargeReceivable(module, userId, assetId)`: what one customer owes us for one module's charges.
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

/// `houseFees(module, assetId)`.
fn house_fees(module: &str, asset_id: &str, direction: &'static str, amount: Amount) -> Leg {
    Leg::available(
        "house",
        &format!("fees:{module}"),
        asset_id,
        direction,
        amount,
    )
}

/// `feeCharge` in either mode, custodial both (the custody switch refuses it while the layer is off). The asset mode
/// (`{ ...i, amount: parseAmount(i.amount) }`): the person's available down, the module's fee pot up, in the asset. The
/// token mode (`{ ...i, grossTokenAmount: parseAmount(i.grossTokenAmount) }`): the same legs in the token, for the gross
/// less the stake discount, the discount rounded up in the payer's favour.
fn fee_charge(input: &Json) -> Result<Request, String> {
    let module = field(input, "module");
    let user_id = field(input, "userId");
    let reason = match input.get("reason") {
        Some(Json::String(r)) => r.clone(),
        _ => "fee.charged".to_owned(),
    };
    let key = format!("fee:{module}:{}", field(input, "chargeId"));
    let (asset_id, amount, meta) = if field(input, "mode") == "token" {
        // The gross is what the recipe discounts; only the net it posts must fit the column (`parseUnboundedAmount`).
        let gross = parse_unbounded_amount(field(input, "grossTokenAmount"))?;
        if !gross.is_positive() {
            return Err("fee amount must be positive".to_owned());
        }
        // The record took a whole number in 0..=9999 (`discountBps`); the recipe's own bounds, as it writes them.
        let sent = count(input, "discountBps");
        let bps = match &sent {
            Json::Number(n) if n.fract() == 0.0 && (0.0..=9_999.0).contains(n) => {
                (0..=9_999_i128).find(|b| (*b as f64) == *n)
            }
            _ => None,
        }
        .ok_or_else(|| {
            format!(
                "Fee discount must be between 0 and 9999 bps, got {}",
                sent.compact()
            )
        })?;
        // `parseAmount(net)`: the amount posted fits the column.
        let net = gross
            .less_bps_ceil(bps)
            .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())?;
        if net <= Amount::ZERO {
            return Err("discounted fee amount must be positive".to_owned());
        }
        let meta = vec![
            ("mode".to_owned(), Json::str("token")),
            ("discountBps".to_owned(), sent),
            ("gross".to_owned(), Json::str(gross.scaled_text())),
        ];
        (field(input, "tokenAssetId"), net, meta)
    } else {
        let amount = parse_amount(field(input, "amount"))?;
        if amount <= Amount::ZERO {
            return Err("fee amount must be positive".to_owned());
        }
        let meta = vec![("mode".to_owned(), Json::str("asset"))];
        (field(input, "assetId"), amount, meta)
    };
    Ok(Request {
        idempotency_key: key,
        module: module.to_owned(),
        reason,
        meta,
        entries: vec![
            Leg::available("user", user_id, asset_id, "credit", amount),
            house_fees(module, asset_id, "debit", amount),
        ],
    })
}

/// `chargeEarn`: the price and the units made the recipe's numbers (the charge they give must fit the book), then the
/// receivable down and the module's revenue up.
fn charge_earn(input: &Json) -> Result<Request, String> {
    let per_unit = parse_amount(input.get("price").map_or("", |p| field(p, "perUnit")))?;
    let units_text = field(input, "units");
    // A count of units, not money.
    let units: i128 = units_text
        .parse()
        .map_err(|_| "units must be a whole number, at least one".to_owned())?;
    // `parseAmount(perUnit * units)`: `fitsColumn`.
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

/// `chargeCollect({ ...i, amount: parseAmount(i.amount) })`: what the customer owes comes down; the own-funds place
/// records the money now ours.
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

// ── svc-bank's transfer (`bank.ts` `bankTransfer`) ─────────────────────────────────────────────────────────────────

/// `accountKey(ref)`: owner, asset, kind and the trimmed purpose (`accountPurpose`).
fn account_key(account: &Json) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        field(account, "ownerType"),
        field(account, "ownerId"),
        field(account, "assetId"),
        field(account, "kind"),
        js_trim(field(account, "purpose"))
    )
}

/// `KEY_SPACE_KIND`: a standing order fires `scheduled`; every other key space books `manual`.
fn key_space_kind(space: &str) -> &'static str {
    if space == "sched" {
        "scheduled"
    } else {
        "manual"
    }
}

/// `bankTransfer({ ...i, amount: parseAmount(i.amount) })`: the source account down (credit), the destination up
/// (debit), under `bank.transfer.<space>:<transferId>:<occurrence>`. The record names a key space every time, so the
/// legacy shared key is never built here.
fn bank_transfer(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    if amount <= Amount::ZERO {
        return Err("transfer amount must be positive".to_owned());
    }
    let from = input.get("from").cloned().unwrap_or(Json::Null);
    let to = input.get("to").cloned().unwrap_or(Json::Null);
    let (from_asset, to_asset) = (field(&from, "assetId"), field(&to, "assetId"));
    if from_asset != to_asset {
        return Err(format!(
            "A transfer cannot change asset ({from_asset} \u{2192} {to_asset}); route it through a conversion instead"
        ));
    }
    if account_key(&from) == account_key(&to) {
        return Err("A transfer must have two different accounts".to_owned());
    }
    if field(&from, "kind") != "available" || field(&to, "kind") != "available" {
        return Err(
            "Transfers move between available accounts only \u{2014} locks have their own recipes"
                .to_owned(),
        );
    }
    // The record took a whole number from zero (`requireOccurrence` never refuses it); written as JavaScript writes it.
    let occurrence = input.get("occurrence").cloned().unwrap_or(Json::Null);
    let kind = field(input, "kind");
    let space = field(input, "keySpace");
    if key_space_kind(space) != kind {
        return Err(format!(
            "Key space {space} does not go with a {kind} transfer"
        ));
    }
    let transfer_id = field(input, "transferId");
    if js_trim(transfer_id).is_empty() {
        return Err("A bank transfer needs a transfer id".to_owned());
    }
    let mut meta = vec![
        ("transferId".to_owned(), Json::str(transfer_id)),
        ("occurrence".to_owned(), occurrence.clone()),
    ];
    // A sweep keeps the ordinary transfer reason; the meta names it a sweep.
    if space == "recovery" {
        meta.push(("keySpace".to_owned(), Json::str(space)));
    }
    Ok(Request {
        idempotency_key: format!(
            "bank.transfer.{space}:{transfer_id}:{}",
            occurrence.compact()
        ),
        module: "bank".to_owned(),
        reason: if kind == "scheduled" {
            "bank.transfer.scheduled"
        } else {
            "bank.transfer.manual"
        }
        .to_owned(),
        meta,
        entries: vec![
            Leg {
                account: from,
                direction: "credit",
                amount,
            },
            Leg {
                account: to,
                direction: "debit",
                amount,
            },
        ],
    })
}

// ── svc-bank's holds on received funds (`pay-received-hold.ts`) ────────────────────────────────────────────────────

/// `requireText`: present and not blank, trimmed.
fn require_text<'a>(input: &'a Json, name: &str) -> Result<&'a str, String> {
    let value = js_trim(field(input, name));
    if value.is_empty() {
        return Err(format!("{name} is required for a hold on received funds"));
    }
    Ok(value)
}

/// `payReceivedHold`, `payReceivedRelease` and `payReceivedReturn`, the amounts made the recipe's numbers first
/// (`parseAmount(i.amount)`, then `parseAmount(i.heldAmount)`). The hold moves the recipient's available into its own
/// pot `pay:recv:<holdId>`; a release moves the whole pot back; a return moves it to the payer.
fn received_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let action = match named {
        "payReceivedRelease" => Some("release"),
        "payReceivedReturn" => Some("return"),
        _ => None,
    };
    match action {
        None => {
            if amount <= Amount::ZERO {
                return Err("received-funds hold amount must be positive".to_owned());
            }
        }
        // `requireWhole`: release and return each move the whole hold (RH-2).
        Some(action) => {
            let held = parse_amount(field(input, "heldAmount"))?;
            if amount <= Amount::ZERO {
                return Err(format!("received-funds {action} amount must be positive"));
            }
            if held <= Amount::ZERO {
                return Err("held amount must be positive".to_owned());
            }
            if amount != held {
                return Err(format!(
                    "pay.recv.partial_{action}: a hold on received funds is released or returned whole, never in part"
                ));
            }
        }
    }
    let hold_id = require_text(input, "holdId")?;
    let user_id = require_text(input, "userId")?;
    let asset_id = require_text(input, "assetId")?;
    let pot = Json::obj([
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(user_id)),
        ("assetId", Json::str(asset_id)),
        ("kind", Json::str("hold")),
        ("purpose", Json::str(format!("pay:recv:{hold_id}"))),
    ]);
    let leg = |account: Json, direction| Leg {
        account,
        direction,
        amount,
    };
    let mut meta = vec![("holdId".to_owned(), Json::str(hold_id))];
    let (key, reason, entries) = match action {
        None => (
            format!("pay.recv.hold:{hold_id}"),
            "pay.recv.held",
            vec![
                leg(available("user", user_id, asset_id), "credit"),
                leg(pot, "debit"),
            ],
        ),
        Some("release") => (
            format!("pay.recv.release:{hold_id}"),
            "pay.recv.released",
            vec![
                leg(pot, "credit"),
                leg(available("user", user_id, asset_id), "debit"),
            ],
        ),
        Some(_) => {
            let payer = require_text(input, "payerUserId")?;
            if payer == user_id {
                return Err(
                    "A return goes to the payer; the recipient is released, not returned to"
                        .to_owned(),
                );
            }
            meta.push(("payerUserId".to_owned(), Json::str(payer)));
            (
                format!("pay.recv.return:{hold_id}"),
                "pay.recv.returned",
                vec![
                    leg(pot, "credit"),
                    leg(available("user", payer, asset_id), "debit"),
                ],
            )
        }
    };
    Ok(Request {
        idempotency_key: key,
        module: "bank".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-bank's earn pools (`bank.ts` `earnDeposit`, `earnWithdraw`, `earnPoolFund`, `earnInterest`) ──────────────────

/// `earnPoolReserve(poolId, assetId)`: the pool's yield reserve, `moduleAccount('bank', 'earn:<poolId>', assetId)`.
fn earn_pool_reserve(pool_id: &str, asset_id: &str) -> Json {
    available("module", &format!("bank:earn:{pool_id}"), asset_id)
}

/// `earnDeposit` (into the position's stake pot) and `earnWithdraw` (back out), the amount made the recipe's number
/// first. The pot is `earnStakeAccount(userId, assetId, positionId)`: the user's own `stake`, purpose
/// `bank:earn:<positionId>` (a UUID, so `userStake`'s trim changes nothing).
fn earn_position(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let withdraw = named == "earnWithdraw";
    if amount <= Amount::ZERO {
        return Err(if withdraw {
            "earn withdrawal amount must be positive"
        } else {
            "earn deposit amount must be positive"
        }
        .to_owned());
    }
    let position_id = field(input, "positionId");
    let pool_id = field(input, "poolId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let stake = Json::obj([
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(user_id)),
        ("assetId", Json::str(asset_id)),
        ("kind", Json::str("stake")),
        ("purpose", Json::str(format!("bank:earn:{position_id}"))),
    ]);
    let user = available("user", user_id, asset_id);
    let leg = |account: Json, direction| Leg {
        account,
        direction,
        amount,
    };
    let (key, reason, entries) = if withdraw {
        (
            format!("bank.earn.withdraw:{position_id}"),
            "bank.earn.withdrawn",
            vec![leg(stake, "credit"), leg(user, "debit")],
        )
    } else {
        (
            format!("bank.earn.deposit:{position_id}"),
            "bank.earn.deposited",
            vec![leg(user, "credit"), leg(stake, "debit")],
        )
    };
    Ok(Request {
        idempotency_key: key,
        module: "bank".to_owned(),
        reason: reason.to_owned(),
        meta: vec![
            ("positionId".to_owned(), Json::str(position_id)),
            ("poolId".to_owned(), Json::str(pool_id)),
        ],
        entries,
    })
}

/// `earnPoolFund` with no `from` (the record has none): the bank's own fee revenue down, the pool's reserve up.
fn earn_pool_fund(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    if amount <= Amount::ZERO {
        return Err("pool funding amount must be positive".to_owned());
    }
    let pool_id = field(input, "poolId");
    let funding_id = field(input, "fundingId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("bank.earn.fund:{pool_id}:{funding_id}"),
        module: "bank".to_owned(),
        reason: "bank.earn.pool.funded".to_owned(),
        meta: vec![
            ("poolId".to_owned(), Json::str(pool_id)),
            ("fundingId".to_owned(), Json::str(funding_id)),
        ],
        entries: vec![
            house_fees("bank", asset_id, "credit", amount),
            Leg {
                account: earn_pool_reserve(pool_id, asset_id),
                direction: "debit",
                amount,
            },
        ],
    })
}

/// `daysInGregorianMonth`: the month's length in the written year, or none for a month that is not one.
fn days_in_gregorian_month(year: u32, month: u32) -> Option<u32> {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => Some(31),
        4 | 6 | 9 | 11 => Some(30),
        2 => Some(
            if year.is_multiple_of(400) || (year.is_multiple_of(4) && !year.is_multiple_of(100)) {
                29
            } else {
                28
            },
        ),
        _ => None,
    }
}

/// `accrualCalendarDay`: `YYYY-MM-DD` in ASCII digits, a day the written month has.
fn is_accrual_calendar_day(date: &str) -> bool {
    let b = date.as_bytes();
    let digits = |r: std::ops::Range<usize>| {
        b.get(r.clone())
            .filter(|d| d.iter().all(u8::is_ascii_digit))
            .map(|d| d.iter().fold(0u32, |n, c| n * 10 + u32::from(c - b'0')))
    };
    if b.len() != 10 || b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return false;
    }
    let (Some(year), Some(month), Some(day)) = (digits(0..4), digits(5..7), digits(8..10)) else {
        return false;
    };
    day >= 1 && days_in_gregorian_month(year, month).is_some_and(|length| day <= length)
}

/// `earnInterest`, each payout's amount made the recipe's number and the day's total held to the book first (the door's
/// `parseAmount(sum(...))`), then the recipe: a real calendar day, at least one recipient, each payout above zero. The
/// pool's reserve down by the total; each person's available up by theirs, in the order sent.
fn earn_interest(input: &Json) -> Result<Request, String> {
    let sent = match input.get("payouts") {
        Some(Json::Array(items)) => items.as_slice(),
        _ => &[],
    };
    let mut payouts = Vec::with_capacity(sent.len());
    for p in sent {
        payouts.push((field(p, "userId"), parse_amount(field(p, "amount"))?));
    }
    // Every amount is zero or more, so a running total past the book's bound is a final total past it.
    let total = payouts
        .iter()
        .try_fold(Amount::ZERO, |t, (_, a)| {
            t.checked_add(*a).filter(|t| *t <= MAX_AMOUNT)
        })
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())?;
    let pool_id = field(input, "poolId");
    let date = field(input, "date");
    let asset_id = field(input, "assetId");
    if !is_accrual_calendar_day(date) {
        return Err(format!("Accrual date must be YYYY-MM-DD, got \"{date}\""));
    }
    if payouts.is_empty() {
        return Err("An interest accrual with no recipients is not a transaction".to_owned());
    }
    if let Some((user_id, _)) = payouts.iter().find(|(_, a)| *a <= Amount::ZERO) {
        return Err(format!("interest for {user_id} must be positive"));
    }
    let mut entries = vec![Leg {
        account: earn_pool_reserve(pool_id, asset_id),
        direction: "credit",
        amount: total,
    }];
    entries.extend(payouts.iter().map(|(user_id, amount)| Leg {
        account: available("user", user_id, asset_id),
        direction: "debit",
        amount: *amount,
    }));
    Ok(Request {
        idempotency_key: format!("bank.interest:{pool_id}:{date}"),
        module: "bank".to_owned(),
        reason: "bank.earn.interest".to_owned(),
        meta: vec![
            ("poolId".to_owned(), Json::str(pool_id)),
            ("date".to_owned(), Json::str(date)),
            (
                "recipients".to_owned(),
                Json::int(i64::try_from(payouts.len()).unwrap_or(i64::MAX)),
            ),
        ],
        entries,
    })
}

// ── Shared account and check shapes (`accounts.ts`, `loans.ts`) ──────────────────────────────────────────────────────

/// An account with a purpose (`userHold`, `userCollateral`, `subAccountHold`): the purpose trimmed, as they write it.
fn purposed(owner_type: &str, owner_id: &str, asset_id: &str, kind: &str, purpose: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset_id)),
        ("kind", Json::str(kind)),
        ("purpose", Json::str(js_trim(purpose))),
    ])
}

/// `loanReserve(assetId)`: `moduleAccount('bank', 'loan-reserve', assetId)`.
fn loan_reserve(asset_id: &str) -> Json {
    available("module", "bank:loan-reserve", asset_id)
}

/// `loanCollateralAccount(userId, assetId, loanId)`: the borrower's own `collateral`, purpose `loan:<loanId>`.
fn loan_collateral_account(user_id: &str, asset_id: &str, loan_id: &str) -> Json {
    purposed(
        "user",
        user_id,
        asset_id,
        "collateral",
        &format!("loan:{loan_id}"),
    )
}

/// `houseFees(module, assetId)` as an account.
fn house_fees_account(module: &str, asset_id: &str) -> Json {
    available("house", &format!("fees:{module}"), asset_id)
}

/// `rewardsEngine(assetId)`.
fn rewards_engine(asset_id: &str) -> Json {
    available("house", "rewards-engine", asset_id)
}

/// `railBoundary(rail, assetId)`.
fn rail_boundary(rail: &str, asset_id: &str) -> Json {
    available("treasury", &format!("rail:{rail}"), asset_id)
}

/// `requireId`: present and not blank.
fn require_id(input: &Json, name: &str) -> Result<(), String> {
    if js_trim(field(input, name)).is_empty() {
        return Err(format!("{name} must be a non-blank id"));
    }
    Ok(())
}

/// `requirePositive`.
fn require_positive(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be positive"));
    }
    Ok(())
}

/// A whole number the record took (`SEQUENCE`), as the parsed inputs hold it.
fn count(input: &Json, name: &str) -> Json {
    input.get(name).cloned().unwrap_or(Json::Null)
}

/// `amount.toString()` on the recipe's bigint: the scaled integer, not the decimal.
fn scaled_text(amount: Amount) -> Json {
    Json::str(amount.scaled().to_string())
}

/// `parseAmount(a + b)`: the sum of two amounts the book can hold, or the book's refusal.
fn fits_sum(a: Amount, b: Amount) -> Result<Amount, String> {
    a.checked_add(b)
        .filter(|t| (-MAX_AMOUNT..=MAX_AMOUNT).contains(t))
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())
}

/// A leg of `amount` on `account`.
fn leg(account: Json, direction: &'static str, amount: Amount) -> Leg {
    Leg {
        account,
        direction,
        amount,
    }
}

// ── svc-bank's loans (`loans.ts`) ────────────────────────────────────────────────────────────────────────────────

/// `loanCollateralLock` (available into the loan's collateral pot) and `loanCollateralRelease` (back out), the amount
/// made the recipe's number first.
fn loan_collateral(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = named == "loanCollateralRelease";
    require_id(input, "loanId")?;
    require_id(input, "userId")?;
    require_id(input, "collateralAssetId")?;
    require_positive(
        if release {
            "collateral release amount"
        } else {
            "collateral amount"
        },
        amount,
    )?;
    let loan_id = field(input, "loanId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "collateralAssetId");
    let sequence = count(input, "sequence");
    let pot = loan_collateral_account(user_id, asset_id, loan_id);
    let user = available("user", user_id, asset_id);
    let (key, reason, entries) = if release {
        (
            format!(
                "bank.loan.collateral.release:{loan_id}:{}",
                sequence.compact()
            ),
            "loan.collateral.released",
            vec![leg(pot, "credit", amount), leg(user, "debit", amount)],
        )
    } else {
        (
            format!("bank.loan.collateral.lock:{loan_id}:{}", sequence.compact()),
            "loan.collateral.locked",
            vec![leg(user, "credit", amount), leg(pot, "debit", amount)],
        )
    };
    Ok(Request {
        idempotency_key: key,
        module: "bank".to_owned(),
        reason: reason.to_owned(),
        meta: vec![
            ("loanId".to_owned(), Json::str(loan_id)),
            ("sequence".to_owned(), sequence),
        ],
        entries,
    })
}

/// `loanDraw`: the principal from the lending reserve to the borrower.
fn loan_draw(input: &Json) -> Result<Request, String> {
    let principal = parse_amount(field(input, "principal"))?;
    require_id(input, "loanId")?;
    require_id(input, "userId")?;
    require_id(input, "debtAssetId")?;
    require_positive("loan principal", principal)?;
    let loan_id = field(input, "loanId");
    let asset_id = field(input, "debtAssetId");
    Ok(Request {
        idempotency_key: format!("bank.loan.draw:{loan_id}"),
        module: "bank".to_owned(),
        reason: "loan.drawn".to_owned(),
        meta: vec![("loanId".to_owned(), Json::str(loan_id))],
        entries: vec![
            leg(loan_reserve(asset_id), "credit", principal),
            leg(
                available("user", field(input, "userId"), asset_id),
                "debit",
                principal,
            ),
        ],
    })
}

/// `loanRepay`: the borrower's available down by the total; principal back to the reserve, interest to the bank's
/// revenue, each only when above zero. The door holds the total to the book first.
fn loan_repay(input: &Json) -> Result<Request, String> {
    let principal = parse_amount(field(input, "principal"))?;
    let interest = parse_amount(field(input, "interest"))?;
    fits_sum(principal, interest)?;
    require_id(input, "loanId")?;
    require_id(input, "userId")?;
    require_id(input, "debtAssetId")?;
    // `requireNonNegative` never refuses: the record takes no sign.
    let total = principal + interest;
    require_positive("total repayment", total)?;
    let loan_id = field(input, "loanId");
    let asset_id = field(input, "debtAssetId");
    let sequence = count(input, "sequence");
    let mut entries = vec![leg(
        available("user", field(input, "userId"), asset_id),
        "credit",
        total,
    )];
    if principal > Amount::ZERO {
        entries.push(leg(loan_reserve(asset_id), "debit", principal));
    }
    if interest > Amount::ZERO {
        entries.push(leg(house_fees_account("bank", asset_id), "debit", interest));
    }
    Ok(Request {
        idempotency_key: format!("bank.loan.repay:{loan_id}:{}", sequence.compact()),
        module: "bank".to_owned(),
        reason: "loan.repaid".to_owned(),
        meta: vec![
            ("loanId".to_owned(), Json::str(loan_id)),
            ("sequence".to_owned(), sequence),
            ("principal".to_owned(), scaled_text(principal)),
            ("interest".to_owned(), scaled_text(interest)),
        ],
        entries,
    })
}

/// `loanReserveFund` with no `from` (the record has none): the bank's own fee revenue into the lending reserve.
fn loan_reserve_fund(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_id(input, "fundingId")?;
    require_id(input, "debtAssetId")?;
    require_positive("reserve funding amount", amount)?;
    let funding_id = field(input, "fundingId");
    let asset_id = field(input, "debtAssetId");
    Ok(Request {
        idempotency_key: format!("bank.loan.reserve.fund:{asset_id}:{funding_id}"),
        module: "bank".to_owned(),
        reason: "loan.reserve.funded".to_owned(),
        meta: vec![("fundingId".to_owned(), Json::str(funding_id))],
        entries: vec![
            leg(house_fees_account("bank", asset_id), "credit", amount),
            leg(loan_reserve(asset_id), "debit", amount),
        ],
    })
}

/// The sum of non-negative scaled integers, written as JavaScript writes the bigint: four amounts the book holds may
/// together pass `i128`.
fn scaled_sum_text(parts: &[Amount]) -> String {
    let mut digits: Vec<u8> = vec![0];
    for part in parts {
        let text = part.scaled().unsigned_abs().to_string();
        let add: Vec<u8> = text.bytes().rev().map(|b| b - b'0').collect();
        let mut carry = 0u8;
        let len = digits.len().max(add.len());
        digits.resize(len, 0);
        for (i, d) in digits.iter_mut().enumerate() {
            let s = *d + add.get(i).copied().unwrap_or(0) + carry;
            *d = s % 10;
            carry = s / 10;
        }
        if carry > 0 {
            digits.push(carry);
        }
    }
    while digits.len() > 1 && digits.last() == Some(&0) {
        digits.pop();
    }
    digits.iter().rev().map(|d| char::from(b'0' + d)).collect()
}

/// `loanLiquidate`: one rung, the amounts made the recipe's numbers in the door's order (the house's share held to the
/// book first), then the recipe's checks in its order. The collateral goes from the loan's pot to the buyer; the
/// buyer's payment splits four ways.
fn loan_liquidate(input: &Json) -> Result<Request, String> {
    let interest = parse_amount(field(input, "interestRepaid"))?;
    let penalty = parse_amount(field(input, "penalty"))?;
    let house = fits_sum(interest, penalty)?;
    let sold = parse_amount(field(input, "collateralSold"))?;
    let proceeds = parse_amount(field(input, "proceeds"))?;
    let principal = parse_amount(field(input, "principalRepaid"))?;
    let surplus = parse_amount(field(input, "surplusToBorrower"))?;
    let mark = parse_amount(field(input, "markPrice"))?;
    for name in ["loanId", "userId", "collateralAssetId", "debtAssetId"] {
        require_id(input, name)?;
    }
    require_positive("collateral sold", sold)?;
    require_positive("liquidation proceeds", proceeds)?;
    require_positive("mark price", mark)?;
    let collateral_asset = field(input, "collateralAssetId");
    let debt_asset = field(input, "debtAssetId");
    if collateral_asset == debt_asset {
        return Err(format!(
            "A liquidation sells collateral for the debt asset; both are {debt_asset}. Settle a same-asset loan with \
             loanRepay against released collateral instead."
        ));
    }
    let allocated = [principal, interest, penalty, surplus];
    let fits = principal
        .checked_add(interest)
        .and_then(|t| t.checked_add(penalty))
        .and_then(|t| t.checked_add(surplus));
    if fits != Some(proceeds) {
        return Err(format!(
            "Liquidation proceeds must be fully allocated: principal + interest + penalty + surplus = {}, proceeds = {}. \
             Every unit realised belongs to someone \u{2014} an unallocated remainder is value the borrower paid for \
             that nobody has claimed.",
            scaled_sum_text(&allocated),
            proceeds.scaled()
        ));
    }
    let buyer = input.get("buyer").cloned().unwrap_or(Json::Null);
    let collateral_to = buyer.get("collateralTo").cloned().unwrap_or(Json::Null);
    let proceeds_from = buyer.get("proceedsFrom").cloned().unwrap_or(Json::Null);
    let to_asset = field(&collateral_to, "assetId");
    if to_asset != collateral_asset {
        return Err(format!(
            "Buyer's collateral account is in {to_asset}, expected {collateral_asset}"
        ));
    }
    let from_asset = field(&proceeds_from, "assetId");
    if from_asset != debt_asset {
        return Err(format!(
            "Buyer's payment account is in {from_asset}, expected {debt_asset}"
        ));
    }
    let loan_id = field(input, "loanId");
    let user_id = field(input, "userId");
    let tranche = count(input, "tranche");
    let mut entries = vec![
        leg(
            loan_collateral_account(user_id, collateral_asset, loan_id),
            "credit",
            sold,
        ),
        leg(collateral_to, "debit", sold),
        leg(proceeds_from, "credit", proceeds),
    ];
    if principal > Amount::ZERO {
        entries.push(leg(loan_reserve(debt_asset), "debit", principal));
    }
    if house > Amount::ZERO {
        entries.push(leg(house_fees_account("bank", debt_asset), "debit", house));
    }
    if surplus > Amount::ZERO {
        entries.push(leg(
            available("user", user_id, debt_asset),
            "debit",
            surplus,
        ));
    }
    Ok(Request {
        idempotency_key: format!("bank.loan.liquidate:{loan_id}:{}", tranche.compact()),
        module: "bank".to_owned(),
        reason: "loan.liquidated".to_owned(),
        meta: vec![
            ("loanId".to_owned(), Json::str(loan_id)),
            ("tranche".to_owned(), tranche),
            ("markPrice".to_owned(), scaled_text(mark)),
            ("collateralSold".to_owned(), scaled_text(sold)),
            ("proceeds".to_owned(), scaled_text(proceeds)),
        ],
        entries,
    })
}

/// `loanBadDebt`: the insurance fund covers the shortfall into the lending reserve, once per loan.
fn loan_bad_debt(input: &Json) -> Result<Request, String> {
    let shortfall = parse_amount(field(input, "shortfall"))?;
    require_id(input, "loanId")?;
    require_id(input, "debtAssetId")?;
    require_positive("bad debt shortfall", shortfall)?;
    let loan_id = field(input, "loanId");
    let asset_id = field(input, "debtAssetId");
    Ok(Request {
        idempotency_key: format!("bank.loan.baddebt:{loan_id}"),
        module: "bank".to_owned(),
        reason: "loan.bad_debt.covered".to_owned(),
        meta: vec![("loanId".to_owned(), Json::str(loan_id))],
        entries: vec![
            leg(
                available("house", "insurance-fund", asset_id),
                "credit",
                shortfall,
            ),
            leg(loan_reserve(asset_id), "debit", shortfall),
        ],
    })
}

// ── svc-bank's business approvals and payroll (`bank.ts`) ─────────────────────────────────────────────────────────

/// `businessApprovalHoldFor(from, approvalId)`: the purposed hold on the debit pot's own owner. The record takes only
/// a person's or a named space's available balance, so the recipe's other refusals never fire.
fn business_hold_for(from: &Json, approval_id: &str) -> Json {
    purposed(
        field(from, "ownerType"),
        field(from, "ownerId"),
        field(from, "assetId"),
        "hold",
        &format!("business-approval:{approval_id}"),
    )
}

/// `businessApprovalHold` (the space's available into the approval's hold), `businessApprovalRelease` (back) and
/// `businessApprovalSettle` (the hold to the destination), the amount made the recipe's number first.
fn business_approval(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let approval_id = field(input, "approvalId");
    let from = input.get("from").cloned().unwrap_or(Json::Null);
    let (key, reason, entries) = match named {
        "businessApprovalHold" => {
            require_positive("business approval hold amount", amount)?;
            let hold = business_hold_for(&from, approval_id);
            (
                format!("bank.business.hold:{approval_id}"),
                "bank.business.approval.held",
                vec![leg(from, "credit", amount), leg(hold, "debit", amount)],
            )
        }
        "businessApprovalRelease" => {
            require_positive("business approval release amount", amount)?;
            let hold = business_hold_for(&from, approval_id);
            (
                format!("bank.business.release:{approval_id}"),
                "bank.business.approval.released",
                vec![leg(hold, "credit", amount), leg(from, "debit", amount)],
            )
        }
        _ => {
            require_positive("business approval settle amount", amount)?;
            let to = input.get("to").cloned().unwrap_or(Json::Null);
            let (from_asset, to_asset) = (field(&from, "assetId"), field(&to, "assetId"));
            if from_asset != to_asset {
                return Err(format!(
                    "Business approval settle cannot change asset ({from_asset} \u{2192} {to_asset})"
                ));
            }
            let hold = business_hold_for(&from, approval_id);
            (
                format!("bank.business.settle:{approval_id}"),
                "bank.business.approval.settled",
                vec![leg(hold, "credit", amount), leg(to, "debit", amount)],
            )
        }
    };
    Ok(Request {
        idempotency_key: key,
        module: "bank".to_owned(),
        reason: reason.to_owned(),
        meta: vec![("approvalId".to_owned(), Json::str(approval_id))],
        entries,
    })
}

/// `businessPayroll`: each line's amount made the recipe's number and the run's total held to the book first, then the
/// recipe: at least one line, each above zero, in the source's asset, no account paid twice and never the source.
fn business_payroll(input: &Json) -> Result<Request, String> {
    let sent = match input.get("recipients") {
        Some(Json::Array(items)) => items.as_slice(),
        _ => &[],
    };
    let mut lines = Vec::with_capacity(sent.len());
    for line in sent {
        let to = line.get("to").cloned().unwrap_or(Json::Null);
        lines.push((to, parse_amount(field(line, "amount"))?));
    }
    // Every amount is zero or more, so a running total past the book's bound is a final total past it.
    let total = lines
        .iter()
        .try_fold(Amount::ZERO, |t, (_, a)| {
            t.checked_add(*a).filter(|t| *t <= MAX_AMOUNT)
        })
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())?;
    if lines.is_empty() {
        return Err("A payroll with no recipients is not a transaction".to_owned());
    }
    let from = input.get("from").cloned().unwrap_or(Json::Null);
    let from_asset = field(&from, "assetId");
    let mut seen = vec![account_key(&from)];
    for (to, amount) in &lines {
        let key = account_key(to);
        require_positive(&format!("payroll for {key}"), *amount)?;
        let to_asset = field(to, "assetId");
        if to_asset != from_asset {
            return Err(format!(
                "Payroll cannot change asset ({from_asset} \u{2192} {to_asset}); rates are not invented here"
            ));
        }
        if seen.contains(&key) {
            return Err("Payroll cannot pay the same account twice, or pay the source".to_owned());
        }
        seen.push(key);
    }
    let payroll_id = field(input, "payrollId");
    let mut entries = vec![leg(from, "credit", total)];
    entries.extend(
        lines
            .into_iter()
            .map(|(to, amount)| leg(to, "debit", amount)),
    );
    Ok(Request {
        idempotency_key: format!("bank.business.payroll:{payroll_id}"),
        module: "bank".to_owned(),
        reason: "bank.business.payroll.settled".to_owned(),
        meta: vec![
            ("payrollId".to_owned(), Json::str(payroll_id)),
            (
                "recipients".to_owned(),
                Json::int(i64::try_from(sent.len()).unwrap_or(i64::MAX)),
            ),
        ],
        entries,
    })
}

// ── svc-bank's ramps, card holds and cashback (`recipes/index.ts`) ──────────────────────────────────────────────────

/// `deposit` with no sub-account and no unconfirmed flag (the record has neither): the rail boundary into the
/// person's available.
fn deposit(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("deposit amount", amount)?;
    let rail = field(input, "rail");
    let rail_ref = field(input, "railRef");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("deposit:{rail}:{rail_ref}"),
        module: "ledger".to_owned(),
        reason: "deposit.credited".to_owned(),
        meta: vec![
            ("rail".to_owned(), Json::str(rail)),
            ("railRef".to_owned(), Json::str(rail_ref)),
        ],
        entries: vec![
            leg(rail_boundary(rail, asset_id), "credit", amount),
            leg(
                available("user", field(input, "userId"), asset_id),
                "debit",
                amount,
            ),
        ],
    })
}

/// `depositReverse` with no sub-account and no unconfirmed flag (the record has neither): the inverse of `deposit`, the
/// person's available back to the rail boundary, keyed by the deposit's own id (`depositId.trim()`; the record takes none
/// with spaces).
fn deposit_reverse(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("deposit reversal amount", amount)?;
    let deposit_id = js_trim(field(input, "depositId"));
    if deposit_id.is_empty() {
        return Err("deposit reversal requires a deposit id".to_owned());
    }
    let rail = field(input, "rail");
    let rail_ref = field(input, "railRef");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("deposit.reverse:{deposit_id}"),
        module: "ledger".to_owned(),
        reason: "deposit.reversed".to_owned(),
        meta: vec![
            ("rail".to_owned(), Json::str(rail)),
            ("railRef".to_owned(), Json::str(rail_ref)),
            ("depositId".to_owned(), Json::str(deposit_id)),
        ],
        entries: vec![
            leg(rail_boundary(rail, asset_id), "debit", amount),
            leg(
                available("user", field(input, "userId"), asset_id),
                "credit",
                amount,
            ),
        ],
    })
}

/// `withdrawHold` (available into the withdrawal's own hold), `withdrawSettle` (the hold to the rail) and
/// `withdrawReverse` (the hold back). A fee (`withdrawFee`: absent or zero is none) rides on top of the amount: the hold
/// and the reverse move the total, the settle sends the amount to the rail and the fee to `pay`'s fee pot, and the meta
/// names it (`withdrawMeta`).
fn withdraw(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("withdrawal amount", amount)?;
    let fee = match input.get("fee") {
        Some(Json::String(s)) => parse_amount(s)?,
        _ => Amount::ZERO,
    };
    let fee = if fee == Amount::ZERO {
        None
    } else {
        require_positive("withdrawal fee", fee)?;
        Some(fee)
    };
    let total = match fee {
        Some(f) => fits_sum(amount, f)?,
        None => amount,
    };
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let rail = field(input, "rail");
    let withdrawal_id = field(input, "withdrawalId");
    let hold = purposed(
        "user",
        user_id,
        asset_id,
        "hold",
        &format!("withdraw:{withdrawal_id}"),
    );
    let user = available("user", user_id, asset_id);
    let (key, reason, entries) = match named {
        "withdrawHold" => (
            format!("withdraw.hold:{withdrawal_id}"),
            "withdraw.held",
            vec![leg(user, "credit", total), leg(hold, "debit", total)],
        ),
        "withdrawSettle" => {
            let mut entries = vec![
                leg(hold, "credit", total),
                leg(rail_boundary(rail, asset_id), "debit", amount),
            ];
            if let Some(f) = fee {
                entries.push(house_fees("pay", asset_id, "debit", f));
            }
            (
                format!("withdraw.settle:{withdrawal_id}"),
                "withdraw.settled",
                entries,
            )
        }
        _ => (
            format!("withdraw.reverse:{withdrawal_id}"),
            "withdraw.reversed",
            vec![leg(hold, "credit", total), leg(user, "debit", total)],
        ),
    };
    let mut meta = vec![
        ("rail".to_owned(), Json::str(rail)),
        ("withdrawalId".to_owned(), Json::str(withdrawal_id)),
    ];
    if let Some(f) = fee {
        meta.push(("fee".to_owned(), Json::str(format_amount(f))));
    }
    Ok(Request {
        idempotency_key: key,
        module: "ledger".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-pay's chargebacks (`chargeback.ts`) ─────────────────────────────────────────────────────────────────────────

/// The chargeback meta both `chargebackOpen` and `chargebackShortfall` start with.
fn chargeback_meta(input: &Json) -> Vec<(String, Json)> {
    ["disputeId", "paymentId", "merchantId", "rail"]
        .into_iter()
        .map(|k| (k.to_owned(), Json::str(field(input, k))))
        .collect()
}

/// `chargebackOpen` (the merchant's legs to the rail) and `chargebackWon` (the rail back to the same legs): the clearing
/// leg on `pay:clearing:<merchantId>`, the settled leg on `pay:proceeds:<merchantId>` or, with `settledPot: user`, the
/// owner's available. A zero leg is left out; the total (both legs, which must fit the book) must be positive.
fn chargeback(named: &str, input: &Json) -> Result<Request, String> {
    let from_clearing = parse_amount(field(input, "fromClearing"))?;
    let from_balance = parse_amount(field(input, "fromMerchantBalance"))?;
    let total = fits_sum(from_clearing, from_balance)?;
    let won = named == "chargebackWon";
    require_positive(
        if won {
            "recovered chargeback amount"
        } else {
            "chargeback amount"
        },
        total,
    )?;
    let merchant_id = field(input, "merchantId");
    let asset_id = field(input, "assetId");
    let clearing = available("module", &format!("pay:clearing:{merchant_id}"), asset_id);
    let settled = if field(input, "settledPot") == "user" {
        available("user", field(input, "merchantUserId"), asset_id)
    } else {
        available("module", &format!("pay:proceeds:{merchant_id}"), asset_id)
    };
    let boundary = rail_boundary(field(input, "rail"), asset_id);
    let (out, back) = if won {
        ("debit", "credit")
    } else {
        ("credit", "debit")
    };
    let mut entries = Vec::new();
    if won {
        entries.push(leg(boundary.clone(), back, total));
    }
    if from_clearing > Amount::ZERO {
        entries.push(leg(clearing, out, from_clearing));
    }
    if from_balance > Amount::ZERO {
        entries.push(leg(settled, out, from_balance));
    }
    if !won {
        entries.push(leg(boundary, back, total));
    }
    let dispute_id = field(input, "disputeId");
    let mut meta = chargeback_meta(input);
    meta.push(("fromClearing".to_owned(), scaled_text(from_clearing)));
    meta.push(("fromMerchantBalance".to_owned(), scaled_text(from_balance)));
    let (key, reason) = if won {
        ("won", "pay.chargeback.won")
    } else {
        ("open", "pay.chargeback.opened")
    };
    Ok(Request {
        idempotency_key: format!("pay.chargeback.{key}:{dispute_id}"),
        module: "pay".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

/// `chargebackShortfall` (the insurance fund covers what the merchant could not, to the rail) and
/// `chargebackShortfallRecovered` (the rail repays the fund).
fn chargeback_shortfall(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let recovered = named == "chargebackShortfallRecovered";
    require_positive(
        if recovered {
            "recovered shortfall"
        } else {
            "chargeback shortfall"
        },
        amount,
    )?;
    let asset_id = field(input, "assetId");
    let fund = available("house", "insurance-fund", asset_id);
    let boundary = rail_boundary(field(input, "rail"), asset_id);
    let dispute_id = field(input, "disputeId");
    let (key, reason, entries) = if recovered {
        (
            format!("pay.chargeback.shortfall.recovered:{dispute_id}"),
            "pay.chargeback.shortfall.recovered",
            vec![leg(boundary, "credit", amount), leg(fund, "debit", amount)],
        )
    } else {
        (
            format!("pay.chargeback.shortfall:{dispute_id}"),
            "pay.chargeback.shortfall.covered",
            vec![leg(fund, "credit", amount), leg(boundary, "debit", amount)],
        )
    };
    Ok(Request {
        idempotency_key: key,
        module: "pay".to_owned(),
        reason: reason.to_owned(),
        meta: chargeback_meta(input),
        entries,
    })
}

// ── svc-pay's FX conversions (`conversion.ts`) ──────────────────────────────────────────────────────────────────────

/// `fxConversionHold` (clearing into `conversion:<conversionId>`) and `fxConversionRelease` (back out, keyed by
/// `sequence` or `0` when omitted).
fn fx_conversion_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("conversion hold amount", amount)?;
    let conversion_id = field(input, "conversionId");
    let merchant_id = field(input, "merchantId");
    let from_asset = field(input, "fromAsset");
    let clearing_owner = format!("pay:clearing:{merchant_id}");
    let clearing = available("module", &clearing_owner, from_asset);
    let hold = purposed(
        "module",
        &clearing_owner,
        from_asset,
        "hold",
        &format!("conversion:{conversion_id}"),
    );
    let meta = ["conversionId", "merchantId", "fromAsset"]
        .into_iter()
        .map(|k| (k.to_owned(), Json::str(field(input, k))))
        .collect();
    let (idempotency_key, reason, entries) = if named == "fxConversionRelease" {
        let seq = input
            .get("sequence")
            .cloned()
            .unwrap_or_else(|| Json::int(0))
            .compact();
        (
            format!("pay.conversion.release:{conversion_id}:{seq}"),
            "pay.conversion.released",
            vec![leg(hold, "credit", amount), leg(clearing, "debit", amount)],
        )
    } else {
        (
            format!("pay.conversion.hold:{conversion_id}"),
            "pay.conversion.held",
            vec![leg(clearing, "credit", amount), leg(hold, "debit", amount)],
        )
    };
    Ok(Request {
        idempotency_key,
        module: "pay".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

/// `fxConversion` (fill from the clearing hold), `fxConversionReverse` (below-minimum fill settled directly from the
/// clearing hold onto house inventory) and `fxConversionLateFill` (late venue fill funded from merchant clearing or
/// house inventory). A zero fee or spread is omitted; `toAmount + feeAmount + spreadAmount` must fit the book.
fn fx_conversion(named: &str, input: &Json) -> Result<Request, String> {
    let from_amount = parse_amount(field(input, "fromAmount"))?;
    let to_amount = parse_amount(field(input, "toAmount"))?;
    let fee_amount = parse_amount(field(input, "feeAmount"))?;
    let spread_amount = parse_amount(field(input, "spreadAmount"))?;
    let gross_to = fits_sum(fits_sum(to_amount, fee_amount)?, spread_amount)?;
    let from_asset = field(input, "fromAsset");
    let to_asset = field(input, "toAsset");
    if from_asset == to_asset {
        return Err("conversion assets must differ".to_owned());
    }
    require_positive("conversion from amount", from_amount)?;
    require_positive("conversion to amount", to_amount)?;
    let conversion_id = field(input, "conversionId");
    let merchant_id = field(input, "merchantId");
    let merchant_user_id = field(input, "merchantUserId");
    let venue_id = field(input, "venueId");
    let clearing_owner = format!("pay:clearing:{merchant_id}");
    let venue_owner = format!("venue:{venue_id}");
    let fill_meta = || -> Vec<(String, Json)> {
        [
            "conversionId",
            "merchantId",
            "venueId",
            "fromAsset",
            "toAsset",
        ]
        .into_iter()
        .map(|k| (k.to_owned(), Json::str(field(input, k))))
        .collect()
    };
    let push_fees = |entries: &mut Vec<Leg>, direction: &'static str| {
        if fee_amount > Amount::ZERO {
            entries.push(leg(
                house_fees_account("pay", to_asset),
                direction,
                fee_amount,
            ));
        }
        if spread_amount > Amount::ZERO {
            entries.push(leg(
                house_fees_account("pay", to_asset),
                direction,
                spread_amount,
            ));
        }
    };
    match named {
        "fxConversion" => {
            let mut entries = vec![
                leg(
                    purposed(
                        "module",
                        &clearing_owner,
                        from_asset,
                        "hold",
                        &format!("conversion:{conversion_id}"),
                    ),
                    "credit",
                    from_amount,
                ),
                leg(
                    available("treasury", &venue_owner, from_asset),
                    "debit",
                    from_amount,
                ),
                leg(
                    available("treasury", &venue_owner, to_asset),
                    "credit",
                    gross_to,
                ),
                leg(
                    available("user", merchant_user_id, to_asset),
                    "debit",
                    to_amount,
                ),
            ];
            push_fees(&mut entries, "debit");
            Ok(Request {
                idempotency_key: format!("pay.conversion:{conversion_id}"),
                module: "pay".to_owned(),
                reason: "pay.conversion.booked".to_owned(),
                meta: fill_meta(),
                entries,
            })
        }
        "fxConversionReverse" => Ok(Request {
            idempotency_key: format!("pay.conversion.reverse:{conversion_id}"),
            module: "pay".to_owned(),
            reason: "pay.conversion.reversed".to_owned(),
            meta: fill_meta(),
            entries: vec![
                leg(
                    purposed(
                        "module",
                        &clearing_owner,
                        from_asset,
                        "hold",
                        &format!("conversion:{conversion_id}"),
                    ),
                    "credit",
                    from_amount,
                ),
                leg(
                    available("module", &clearing_owner, from_asset),
                    "debit",
                    from_amount,
                ),
                leg(
                    available("treasury", "pay:fx-inventory", from_asset),
                    "credit",
                    from_amount,
                ),
                leg(
                    available("treasury", &venue_owner, from_asset),
                    "debit",
                    from_amount,
                ),
                leg(
                    available("treasury", &venue_owner, to_asset),
                    "credit",
                    gross_to,
                ),
                leg(
                    available("treasury", "pay:fx-inventory", to_asset),
                    "debit",
                    gross_to,
                ),
            ],
        }),
        _ => {
            let audit_id = field(input, "auditId");
            let funding = field(input, "funding");
            let meta = [
                "auditId",
                "conversionId",
                "merchantId",
                "venueId",
                "funding",
                "fromAsset",
                "toAsset",
            ]
            .into_iter()
            .map(|k| (k.to_owned(), Json::str(field(input, k))))
            .collect();
            let idempotency_key = format!("pay.conversion.late:{audit_id}");
            if funding == "inventory" {
                Ok(Request {
                    idempotency_key,
                    module: "pay".to_owned(),
                    reason: "pay.conversion.late_shortfall".to_owned(),
                    meta,
                    entries: vec![
                        leg(
                            available("treasury", "pay:fx-inventory", from_asset),
                            "credit",
                            from_amount,
                        ),
                        leg(
                            available("treasury", &venue_owner, from_asset),
                            "debit",
                            from_amount,
                        ),
                        leg(
                            available("treasury", &venue_owner, to_asset),
                            "credit",
                            gross_to,
                        ),
                        leg(
                            available("treasury", "pay:fx-inventory", to_asset),
                            "debit",
                            gross_to,
                        ),
                    ],
                })
            } else {
                let mut entries = vec![
                    leg(
                        available("module", &clearing_owner, from_asset),
                        "credit",
                        from_amount,
                    ),
                    leg(
                        available("treasury", &venue_owner, from_asset),
                        "debit",
                        from_amount,
                    ),
                    leg(
                        available("treasury", &venue_owner, to_asset),
                        "credit",
                        gross_to,
                    ),
                    leg(
                        available("user", merchant_user_id, to_asset),
                        "debit",
                        to_amount,
                    ),
                ];
                push_fees(&mut entries, "debit");
                Ok(Request {
                    idempotency_key,
                    module: "pay".to_owned(),
                    reason: "pay.conversion.late_booked".to_owned(),
                    meta,
                    entries,
                })
            }
        }
    }
}

// ── svc-pay's payment capture, outside-custody fees and refunds ──────────────────────────────────────────────────────

/// `paymentCapture` (`recipes/index.ts`): rail capture entering merchant clearing (`pay:clearing:<merchantId>`).
fn payment_capture(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("capture amount", amount)?;
    let payment_id = field(input, "paymentId");
    let merchant_id = field(input, "merchantId");
    let asset_id = field(input, "assetId");
    let rail = field(input, "rail");
    let meta = ["paymentId", "merchantId", "rail", "railRef"]
        .into_iter()
        .map(|k| (k.to_owned(), Json::str(field(input, k))))
        .collect();
    Ok(Request {
        idempotency_key: format!("payment.capture:{payment_id}"),
        module: "pay".to_owned(),
        reason: "payment.captured".to_owned(),
        meta,
        entries: vec![
            leg(
                available("treasury", &format!("rail:{rail}"), asset_id),
                "credit",
                amount,
            ),
            leg(
                available("module", &format!("pay:clearing:{merchant_id}"), asset_id),
                "debit",
                amount,
            ),
        ],
    })
}

/// Read `rate.bps` (0..=10_000 whole integer) from a fee-earn wire input, or `None` when null.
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

/// `merchantFeeEarn` (`merchant-fee.ts`): our fee earned on a payment to a business's own wallet.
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

/// `partnerFeeEarn` (`partner-fee.ts`): our fee earned on a payment a licensed partner processed.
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

/// `paymentRefund` and `paymentRefundReverse` (`recipes/index.ts`): a refund out of clearing, proceeds, or pre-cutover
/// `userAvailable` (`settledPot == "user"`), and its reversal when the rail refuses.
fn payment_refund(named: &str, input: &Json) -> Result<Request, String> {
    let reverse = named == "paymentRefundReverse";
    let amount = parse_amount(field(input, "amount"))?;
    require_positive(
        if reverse {
            "refund reversal amount"
        } else {
            "refund amount"
        },
        amount,
    )?;
    let refund_id = field(input, "refundId");
    let payment_id = field(input, "paymentId");
    let merchant_id = field(input, "merchantId");
    let merchant_user_id = field(input, "merchantUserId");
    let asset_id = field(input, "assetId");
    let rail = field(input, "rail");
    let source = field(input, "source");
    let settled_pot = match input.get("settledPot") {
        Some(Json::String(s)) => Some(s.as_str()),
        _ => None,
    };
    let pot = if source == "clearing" {
        available("module", &format!("pay:clearing:{merchant_id}"), asset_id)
    } else if settled_pot == Some("user") {
        available("user", merchant_user_id, asset_id)
    } else {
        available("module", &format!("pay:proceeds:{merchant_id}"), asset_id)
    };
    let boundary = available("treasury", &format!("rail:{rail}"), asset_id);
    let meta = ["paymentId", "refundId", "source", "rail"]
        .into_iter()
        .map(|k| (k.to_owned(), Json::str(field(input, k))))
        .collect();
    let (idempotency_key, reason, entries) = if reverse {
        (
            format!("payment.refund.reverse:{payment_id}:{refund_id}"),
            "payment.refund.reversed",
            vec![leg(boundary, "credit", amount), leg(pot, "debit", amount)],
        )
    } else {
        (
            format!("payment.refund:{payment_id}:{refund_id}"),
            "payment.refunded",
            vec![leg(pot, "credit", amount), leg(boundary, "debit", amount)],
        )
    };
    Ok(Request {
        idempotency_key,
        module: "pay".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-pay's settlements, merchant proceeds payouts and returned withdrawals ───────────────────────────────────────

/// `merchantSettlement` (`recipes/index.ts`): gross leaves merchant clearing, fee (when above zero) lands in house
/// fees, and net lands in merchant proceeds (`pay:proceeds:<merchantId>`).
fn merchant_settlement(input: &Json) -> Result<Request, String> {
    let gross = parse_amount(field(input, "gross"))?;
    let fee = parse_amount(field(input, "fee"))?;
    require_positive("settlement gross", gross)?;
    if fee < Amount::ZERO {
        return Err("Settlement fee cannot be negative".to_owned());
    }
    let net = gross
        .checked_sub(fee)
        .ok_or_else(|| "Amount does not fit numeric(38,18)".to_owned())?;
    require_positive("settlement net", net)?;
    let merchant_id = field(input, "merchantId");
    let window = field(input, "window");
    let asset_id = field(input, "assetId");
    let mut entries = vec![
        leg(
            available("module", &format!("pay:clearing:{merchant_id}"), asset_id),
            "credit",
            gross,
        ),
        leg(
            available("module", &format!("pay:proceeds:{merchant_id}"), asset_id),
            "debit",
            net,
        ),
    ];
    if fee > Amount::ZERO {
        entries.push(house_fees("pay", asset_id, "debit", fee));
    }
    Ok(Request {
        idempotency_key: format!("settlement:{merchant_id}:{window}:{asset_id}"),
        module: "pay".to_owned(),
        reason: "pay.settled".to_owned(),
        meta: vec![
            ("merchantId".to_owned(), Json::str(merchant_id)),
            ("window".to_owned(), Json::str(window)),
            ("assetId".to_owned(), Json::str(asset_id)),
        ],
        entries,
    })
}

/// `merchantProceedsPayoutHold`, `merchantProceedsPayoutSettle` and `merchantProceedsPayoutReverse`
/// (`recipes/index.ts`): proceeds into its purpose hold (`payout:<withdrawalId>`), then out through the rail or back
/// to proceeds.
fn merchant_proceeds_payout(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let reverse = named == "merchantProceedsPayoutReverse";
    require_positive(
        if reverse {
            "payout reversal amount"
        } else {
            "payout amount"
        },
        amount,
    )?;
    let merchant_id = field(input, "merchantId");
    let asset_id = field(input, "assetId");
    let rail = field(input, "rail");
    let withdrawal_id = field(input, "withdrawalId");
    let proceeds_owner = format!("pay:proceeds:{merchant_id}");
    let proceeds = available("module", &proceeds_owner, asset_id);
    let hold = purposed(
        "module",
        &proceeds_owner,
        asset_id,
        "hold",
        &format!("payout:{withdrawal_id}"),
    );
    let (idempotency_key, reason, entries) = match named {
        "merchantProceedsPayoutHold" => (
            format!("pay.proceeds.payout.hold:{withdrawal_id}"),
            "pay.proceeds.payout.held",
            vec![leg(proceeds, "credit", amount), leg(hold, "debit", amount)],
        ),
        "merchantProceedsPayoutSettle" => (
            format!("pay.proceeds.payout.settle:{withdrawal_id}"),
            "pay.proceeds.payout.settled",
            vec![
                leg(hold, "credit", amount),
                leg(rail_boundary(rail, asset_id), "debit", amount),
            ],
        ),
        _ => (
            format!("pay.proceeds.payout.reverse:{withdrawal_id}"),
            "pay.proceeds.payout.reversed",
            vec![leg(hold, "credit", amount), leg(proceeds, "debit", amount)],
        ),
    };
    Ok(Request {
        idempotency_key,
        module: "pay".to_owned(),
        reason: reason.to_owned(),
        meta: vec![
            ("merchantId".to_owned(), Json::str(merchant_id)),
            ("rail".to_owned(), Json::str(rail)),
            ("withdrawalId".to_owned(), Json::str(withdrawal_id)),
        ],
        entries,
    })
}

/// `withdrawReturned` (`recipes/index.ts`): a settled withdrawal returned from the rail back to the person's
/// available balance, keyed `withdraw.returned:<withdrawalId>`. Carries no fee; `bindings::withdraw_return` binds it
/// to the posted `withdraw.settle:<withdrawalId>`.
fn withdraw_returned(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("returned withdrawal amount", amount)?;
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let rail = field(input, "rail");
    let withdrawal_id = field(input, "withdrawalId");
    Ok(Request {
        idempotency_key: format!("withdraw.returned:{withdrawal_id}"),
        module: "ledger".to_owned(),
        reason: "withdraw.returned".to_owned(),
        meta: vec![
            ("rail".to_owned(), Json::str(rail)),
            ("withdrawalId".to_owned(), Json::str(withdrawal_id)),
        ],
        entries: vec![
            leg(rail_boundary(rail, asset_id), "credit", amount),
            leg(available("user", user_id, asset_id), "debit", amount),
        ],
    })
}

/// `rewardPay`: the rewards engine to one person, under the caller's reason.
fn reward_pay(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("reward amount", amount)?;
    let reward_id = field(input, "rewardId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("reward:{reward_id}"),
        module: "token".to_owned(),
        reason: field(input, "reason").to_owned(),
        meta: vec![("rewardId".to_owned(), Json::str(reward_id))],
        entries: vec![
            leg(rewards_engine(asset_id), "credit", amount),
            leg(
                available("user", field(input, "userId"), asset_id),
                "debit",
                amount,
            ),
        ],
    })
}

/// `sweepFeesToRewards`: a module's fee revenue into the rewards engine (svc-bank's `bank`, or an affiliate fee's own module).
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

// ── svc-ops' staff holds (`staff-hold.ts`) ─────────────────────────────────────────────────────────────────────────

/// `requireSequence`: a stored number, a positive decimal integer, so `:` can never reach a key.
fn staff_sequence<'a>(input: &'a Json, name: &str) -> Result<&'a str, String> {
    let value = field(input, name);
    let b = value.as_bytes();
    if b.first().is_some_and(|c| (b'1'..=b'9').contains(c)) && b.iter().all(u8::is_ascii_digit) {
        Ok(value)
    } else {
        Err(format!(
            "{name} must be a positive integer from a stored sequence"
        ))
    }
}

/// `requireText` in `staff-hold.ts`: present and not blank, trimmed.
fn staff_text<'a>(value: &'a str, name: &str) -> Result<&'a str, String> {
    let value = js_trim(value);
    if value.is_empty() {
        return Err(format!("{name} is required for a staff hold"));
    }
    Ok(value)
}

/// `EXPIRY_PATTERN`: `YYYY-MM-DDTHH:MM:SS`, then up to six fraction digits, then `Z`.
fn is_staff_expiry(s: &str) -> bool {
    let b = s.as_bytes();
    let digits =
        |r: std::ops::Range<usize>| b.get(r).is_some_and(|d| d.iter().all(u8::is_ascii_digit));
    let at = |i: usize, c: u8| b.get(i) == Some(&c);
    if b.len() < 20
        || !(digits(0..4)
            && at(4, b'-')
            && digits(5..7)
            && at(7, b'-')
            && digits(8..10)
            && at(10, b'T')
            && digits(11..13)
            && at(13, b':')
            && digits(14..16)
            && at(16, b':')
            && digits(17..19))
    {
        return false;
    }
    match b.len() - 20 {
        0 => at(19, b'Z'),
        n @ 2..=7 => at(19, b'.') && digits(20..19 + n) && at(19 + n, b'Z'),
        _ => false,
    }
}

/// `CONFIRM_ACCOUNT_PATTERN`: a lowercase letter, then up to 62 lowercase letters, digits and dashes.
fn is_confirm_account(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() <= 63
        && b.first().is_some_and(u8::is_ascii_lowercase)
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `staffHoldPlace`, `staffHoldRelease` and `staffHoldConfirm`, the amounts made the recipe's numbers first
/// (`parseAmount(i.amount)`, then `parseAmount(i.heldRemaining)`). Place moves the customer's available into the
/// hold's own pot `ops:hold:<holdNo>`; a release moves part or all of it back; a confirm moves the whole remainder to
/// the owner-named `ops:hold-confirm:<slug>`.
fn staff_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    match named {
        "staffHoldPlace" => require_positive("staff hold amount", amount)?,
        "staffHoldRelease" => require_positive("staff hold release amount", amount)?,
        _ => {
            let held = parse_amount(field(input, "heldRemaining"))?;
            require_positive("staff hold confirm amount", amount)?;
            require_positive("held remaining", held)?;
            if amount != held {
                return Err(
                    "ops.hold_amount_exceeds_remaining: a staff hold confirm moves exactly what is still held"
                        .to_owned(),
                );
            }
        }
    }
    // `pots(input)`.
    let hold_no = staff_sequence(input, "holdNo")?;
    let user_id = staff_text(field(input, "userId"), "userId")?;
    let asset_id = staff_text(field(input, "assetId"), "assetId")?;
    let pot = purposed(
        "user",
        user_id,
        asset_id,
        "hold",
        &format!("ops:hold:{hold_no}"),
    );
    let mine = available("user", user_id, asset_id);
    let mut meta = vec![("holdNo".to_owned(), Json::str(hold_no))];
    let (key, reason, entries) = match named {
        "staffHoldPlace" => (
            format!("ops:hold:{hold_no}"),
            "ops.hold.placed",
            vec![leg(mine, "credit", amount), leg(pot, "debit", amount)],
        ),
        "staffHoldRelease" => {
            let release_no = staff_sequence(input, "releaseNo")?;
            meta.push(("releaseNo".to_owned(), Json::str(release_no)));
            // `releaseCause`.
            let cause = input.get("cause").cloned().unwrap_or(Json::Null);
            match field(&cause, "kind") {
                "expiry" => {
                    let expires_at = field(&cause, "expiresAt");
                    if !is_staff_expiry(expires_at) {
                        return Err(
                            "an expiry release carries the stored expiry instant (ISO 8601, UTC)"
                                .to_owned(),
                        );
                    }
                    meta.push(("cause".to_owned(), Json::str("expiry")));
                    meta.push(("expiresAt".to_owned(), Json::str(expires_at)));
                }
                "approval" => {
                    let approval_id = staff_text(field(&cause, "approvalId"), "approvalId")?;
                    meta.push(("cause".to_owned(), Json::str("approval")));
                    meta.push(("approvalId".to_owned(), Json::str(approval_id)));
                }
                _ => {
                    return Err(
                        "a staff hold release names its cause: a second approver or the expiry worker"
                            .to_owned(),
                    );
                }
            }
            (
                format!("ops:hold-release:{hold_no}:{release_no}"),
                "ops.hold.released",
                vec![leg(pot, "credit", amount), leg(mine, "debit", amount)],
            )
        }
        _ => {
            let attempt = staff_sequence(input, "attempt")?;
            let approval_id = staff_text(field(input, "approvalId"), "approvalId")?;
            let confirm_account = field(input, "confirmAccount");
            if !is_confirm_account(confirm_account) {
                return Err(
                    "confirmAccount must be the owner-named slug (lowercase letters, digits and dashes)"
                        .to_owned(),
                );
            }
            meta.push(("attempt".to_owned(), Json::str(attempt)));
            meta.push(("approvalId".to_owned(), Json::str(approval_id)));
            meta.push(("confirmAccount".to_owned(), Json::str(confirm_account)));
            let destination = available(
                "module",
                &format!("ops:hold-confirm:{confirm_account}"),
                asset_id,
            );
            (
                format!("ops:hold-confirm:{hold_no}:{attempt}"),
                "ops.hold.confirmed",
                vec![
                    leg(pot, "credit", amount),
                    leg(destination, "debit", amount),
                ],
            )
        }
    };
    Ok(Request {
        idempotency_key: key,
        module: "ops".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-token's staking, buyback burn and emission (`recipes/index.ts`) ──────────────────────────────────────────────

/// `stake` (the person's available into their stake row's own pot `token:stake:<stakeId>`) and `unstake` (the pot back).
fn token_stake(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let staking = named == "stake";
    require_positive(
        if staking {
            "stake amount"
        } else {
            "unstake amount"
        },
        amount,
    )?;
    let stake_id = field(input, "stakeId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    // `tokenStakeAccount(userId, assetId, stakeId)`: `userStake` with purpose `token:stake:<stakeId>`.
    let pot = purposed(
        "user",
        user_id,
        asset_id,
        "stake",
        &format!("token:stake:{stake_id}"),
    );
    let mine = available("user", user_id, asset_id);
    let (key, reason, entries) = if staking {
        (
            format!("token.stake:{stake_id}"),
            "token.stake",
            vec![leg(mine, "credit", amount), leg(pot, "debit", amount)],
        )
    } else {
        (
            format!("token.unstake:{stake_id}"),
            "token.unstake",
            vec![leg(pot, "credit", amount), leg(mine, "debit", amount)],
        )
    };
    Ok(Request {
        idempotency_key: key,
        module: "token".to_owned(),
        reason: reason.to_owned(),
        meta: vec![
            ("stakeId".to_owned(), Json::str(stake_id)),
            ("tier".to_owned(), Json::str(field(input, "tier"))),
        ],
        entries,
    })
}

/// `burn` from the rewards engine (the only account the door burns from) into `burnAccount(assetId)`.
fn token_burn(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("burn amount", amount)?;
    let run_id = field(input, "runId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("token.burn:{asset_id}:{run_id}"),
        module: "token".to_owned(),
        reason: "token.burn".to_owned(),
        meta: vec![
            ("runId".to_owned(), Json::str(run_id)),
            ("assetId".to_owned(), Json::str(asset_id)),
        ],
        entries: vec![
            leg(rewards_engine(asset_id), "credit", amount),
            leg(available("house", "burn", asset_id), "debit", amount),
        ],
    })
}

/// `mintEmission` from `mintBoundary(assetId)` into the rewards engine (the only destination the door mints to).
fn token_mint(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("emission amount", amount)?;
    let epoch = count(input, "epoch");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("token.emission:{asset_id}:{}", epoch.compact()),
        module: "token".to_owned(),
        reason: "token.emission".to_owned(),
        meta: vec![
            ("epoch".to_owned(), epoch),
            ("assetId".to_owned(), Json::str(asset_id)),
        ],
        entries: vec![
            leg(available("treasury", "mint", asset_id), "credit", amount),
            leg(rewards_engine(asset_id), "debit", amount),
        ],
    })
}

// ── svc-campaigns' rewards (`campaign-lock.ts`, `reward-owed.ts`) ───────────────────────────────────────────────────

/// `REWARD_KEY_PATTERN` (`campaign-lock.ts`) and `REWARD_ID` (`reward-owed.ts`): a lowercase head, then colon-separated
/// segments of letters, digits, `_` and `-`.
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

/// `reward-owed.ts` `CAMPAIGN_ID`: lowercase, no `:` or `.`.
fn is_campaign_id(s: &str) -> bool {
    let b = s.as_bytes();
    let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    b.first().is_some_and(ok) && b.iter().skip(1).all(|c| ok(c) || matches!(c, b'_' | b'-'))
}

/// `requireCampaignId`.
fn require_campaign_id(value: &str) -> Result<&str, String> {
    if !is_campaign_id(value) {
        return Err(
            "campaignId must be the stored campaign id (lowercase, no `:` or `.`)".to_owned(),
        );
    }
    Ok(value)
}

/// `requireRewardId`: the decision record's key, naming the reward's own campaign.
fn require_reward_id<'a>(value: &'a str, campaign_id: &str) -> Result<&'a str, String> {
    if !is_reward_key(value) {
        return Err("rewardId must be the decision record key (e.g. `campaign:<campaignId>:<accountId>:<task>`)".to_owned());
    }
    if value.split(':').nth(1) != Some(campaign_id) {
        return Err("rewardId must name the reward's own campaign".to_owned());
    }
    Ok(value)
}

/// `requireReference`: an outside record's id, no spaces or colons, at most 128 characters.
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

/// `requirePositive` in `reward-owed.ts`: its own words.
fn above_zero(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be above zero"));
    }
    Ok(())
}

/// `campaignBudgetAccount(campaignId)`: `moduleAccount('campaigns', 'budget:<campaignId>', 'USDC')`.
fn campaign_budget(campaign_id: &str) -> Json {
    available(
        "module",
        &format!("campaigns:budget:{campaign_id}"),
        REWARD_ASSET,
    )
}

/// `rewardOwedAccount(rewardId)`: the reward id written with `:` as `.`.
fn reward_owed(reward_id: &str) -> Json {
    available(
        "module",
        &format!("campaigns:owed:{}", reward_id.replace(':', ".")),
        REWARD_ASSET,
    )
}

/// `REWARD_ASSET`: rewards are owed and paid in USDC (the record takes no other).
const REWARD_ASSET: &str = "USDC";

/// `campaignRewardLock` (the rewards engine into the reward's own pot), `campaignRewardUnlock` (the pot to the customer)
/// and `campaignRewardForfeit` (the pot back to the engine).
fn campaign_lock(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let reward_key = field(input, "rewardKey");
    // `CAMPAIGN_REWARD_KEY_MAX`: `campaigns:forfeit:<rewardKey>` fits the ledger's 200.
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
        "campaignRewardUnlock" => (
            "locked reward unlock amount",
            "unlock",
            "campaigns.reward.unlocked",
        ),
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
        "unlock" => vec![
            leg(pot, "credit", amount),
            leg(available("user", user_id, asset_id), "debit", amount),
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

/// `campaignBudgetFund`: our money set aside for one campaign, the rewards engine into its budget.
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

/// A ceiling half as the record took it: `null` is unset.
fn ceiling_half(input: &Json, name: &str) -> Result<Option<Amount>, String> {
    match input.get("ceiling").and_then(|c| c.get(name)) {
        Some(Json::String(s)) => parse_amount(s).map(Some),
        _ => Ok(None),
    }
}

/// `rewardOwe`: a campaign's budget into what we owe for one reward, refused while the owner's ceiling is unset or
/// would be passed, with the ceiling's own codes (`RewardCeilingUnsetError`, `RewardCeilingExceededError`).
fn reward_owe(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("rewardOwe", &why);
    let amount = parse_amount(field(input, "amount")).map_err(invalid)?;
    let so_far = |k: &str| match input.get("owedSoFar").and_then(|o| o.get(k)) {
        Some(Json::String(s)) => parse_amount(s),
        _ => parse_amount(""),
    };
    let campaign_so_far = so_far("campaign").map_err(invalid)?;
    let total_so_far = so_far("total").map_err(invalid)?;
    // What would be owed must fit the book, as every amount the door takes does.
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

/// `rewardPayOut`: what we owe for one reward, paid from one of our own-funds places, keyed by the chain transaction.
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

/// `rewardReclaim`: an owed, unpaid reward back to the rewards engine, once per reward (`campaigns:reclaim:<rewardId>`,
/// hashed when too long).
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

// ── svc-p2p's escrow (`recipes/index.ts`, `escrow-dispute-law.ts`) ───────────────────────────────────────────────────

/// `FORBIDDEN_MACHINE_RESOLUTION` (`/^(system:|timer:|timeout$|backstop$|auto(?:-refund)?$|automation:)/i`): a refund
/// reason that is a timer's or the system's. JavaScript's `/i` without `u` folds ASCII letters only to ASCII letters, so
/// an ASCII fold is the same test.
fn is_machine_resolution(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    ["system:", "timer:", "automation:"]
        .iter()
        .any(|p| lower.starts_with(p))
        || matches!(
            lower.as_str(),
            "timeout" | "backstop" | "auto" | "auto-refund"
        )
}

/// `escrowLock` (the seller's available into the trade's own pot `trade:<tradeId>`), `escrowRelease` (the pot to the
/// buyer, less the trade's fee, rounded up, to the p2p fee pot) and `escrowRefund` (the pot back to the seller, under a
/// reason that is not a machine's), the amount made the recipe's number first.
fn escrow(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("escrow amount", amount)?;
    let trade_id = field(input, "tradeId");
    let seller_id = field(input, "sellerId");
    let buyer_id = field(input, "buyerId");
    let asset_id = field(input, "assetId");
    let pot = purposed(
        "user",
        seller_id,
        asset_id,
        "escrow",
        &format!("trade:{trade_id}"),
    );
    let trade = ("tradeId".to_owned(), Json::str(trade_id));
    let (key, reason, meta, entries) = match named {
        "escrowLock" => (
            "lock",
            "p2p.escrow.lock",
            vec![trade],
            vec![
                leg(available("user", seller_id, asset_id), "credit", amount),
                leg(pot, "debit", amount),
            ],
        ),
        "escrowRelease" => {
            let fee_bps = count(input, "feeBps");
            // The record took a whole number in 0..=9999 (`feeBps`); the recipe's own bounds, as it writes them.
            let bps = match &fee_bps {
                Json::Number(n) if n.fract() == 0.0 && (0.0..=9_999.0).contains(n) => {
                    (0..=9_999_i128).find(|b| (*b as f64) == *n)
                }
                _ => None,
            }
            .ok_or_else(|| {
                format!(
                    "escrow feeBps must be an integer in 0..9999, got {}",
                    fee_bps.compact()
                )
            })?;
            let fee = mul_ratio(amount, bps, 10_000, Rounding::Ceil);
            let to_buyer = amount - fee;
            if to_buyer <= Amount::ZERO {
                return Err("Fee exceeds escrow value — check fee bps configuration".to_owned());
            }
            let mut entries = vec![
                leg(pot, "credit", amount),
                leg(available("user", buyer_id, asset_id), "debit", to_buyer),
            ];
            if fee > Amount::ZERO {
                entries.push(leg(house_fees_account("p2p", asset_id), "debit", fee));
            }
            (
                "release",
                "p2p.escrow.release",
                vec![trade, ("feeBps".to_owned(), fee_bps)],
                entries,
            )
        }
        _ => {
            let resolution = field(input, "resolution");
            let shown = js_trim(resolution);
            if !shown.is_empty() && is_machine_resolution(shown) {
                return Err(format!(
                    "escrowRefund: resolution \"{shown}\" is a machine disposition — disputed escrow is released only by a human ruling"
                ));
            }
            (
                "refund",
                "p2p.escrow.refund",
                vec![trade, ("resolution".to_owned(), Json::str(resolution))],
                vec![
                    leg(pot, "credit", amount),
                    leg(available("user", seller_id, asset_id), "debit", amount),
                ],
            )
        }
    };
    Ok(Request {
        idempotency_key: format!("p2p.escrow.{key}:{trade_id}"),
        module: "p2p".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-market's purchases (`market.ts`, `market-escrow.ts`) ─────────────────────────────────────────────────────────

/// The commission in basis points the record took (a whole number in 0..=9999), as the recipe's own bounds.
fn commission_bps(input: &Json) -> Result<(i128, Json), String> {
    let given = count(input, "commissionBps");
    match &given {
        Json::Number(n) if n.fract() == 0.0 && (0.0..=9_999.0).contains(n) => {
            (0..=9_999_i128).find(|b| (*b as f64) == *n)
        }
        _ => None,
    }
    .map(|bps| (bps, given.clone()))
    .ok_or_else(|| {
        format!(
            "market commissionBps must be an integer in 0..9999, got {}",
            given.compact()
        )
    })
}

/// `marketPurchase`: the buyer's available pays the price; the seller's available gets it less the commission (rounded
/// down, in the customer's favour), the market fee pot the commission, when there is one.
fn market_purchase(input: &Json) -> Result<Request, String> {
    let price = parse_amount(field(input, "price"))?;
    require_positive("purchase price", price)?;
    let (bps, bps_json) = commission_bps(input)?;
    let purchase_id = js_trim(field(input, "purchaseId"));
    let buyer_id = js_trim(field(input, "buyerId"));
    let vendor_user_id = js_trim(field(input, "vendorUserId"));
    let asset_id = js_trim(field(input, "assetId"));
    let listing_id = js_trim(field(input, "listingId"));
    if buyer_id == vendor_user_id {
        return Err("buyer and vendor must be different users".to_owned());
    }
    let commission = mul_ratio(price, bps, 10_000, Rounding::Floor);
    let vendor_net = price - commission;
    if vendor_net <= Amount::ZERO {
        return Err("Commission leaves the vendor with nothing — check commission bps".to_owned());
    }
    let mut entries = vec![
        leg(available("user", buyer_id, asset_id), "credit", price),
        leg(
            available("user", vendor_user_id, asset_id),
            "debit",
            vendor_net,
        ),
    ];
    if commission > Amount::ZERO {
        entries.push(leg(
            house_fees_account("market", asset_id),
            "debit",
            commission,
        ));
    }
    Ok(Request {
        idempotency_key: format!("market.purchase:{purchase_id}"),
        module: "market".to_owned(),
        reason: "market.purchase".to_owned(),
        meta: vec![
            ("purchaseId".to_owned(), Json::str(purchase_id)),
            ("listingId".to_owned(), Json::str(listing_id)),
            ("commissionBps".to_owned(), bps_json),
            ("commission".to_owned(), scaled_text(commission)),
            ("vendorNet".to_owned(), scaled_text(vendor_net)),
        ],
        entries,
    })
}

/// `marketPurchaseHold` (the buyer's available into the purchase's own pot `market:purchase:<purchaseId>`),
/// `marketPurchaseRefund` (the pot back to the buyer, under the refund's number) and `marketPurchaseRelease` (exactly what
/// is left in the pot to the seller less the commission, rounded down, and the commission to the market fee pot), the
/// amounts made the recipe's numbers first.
fn market_held(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = if named == "marketPurchaseRelease" {
        Some((
            parse_amount(field(input, "heldAmount"))?,
            parse_amount(field(input, "refundedAmount"))?,
        ))
    } else {
        None
    };
    let purchase_id = js_trim(field(input, "purchaseId"));
    let listing_id = js_trim(field(input, "listingId"));
    let buyer_id = js_trim(field(input, "buyerId"));
    let asset_id = js_trim(field(input, "assetId"));
    let pot = purposed(
        "user",
        buyer_id,
        asset_id,
        "escrow",
        &format!("market:purchase:{purchase_id}"),
    );
    let own = available("user", buyer_id, asset_id);
    let ids = || {
        vec![
            ("purchaseId".to_owned(), Json::str(purchase_id)),
            ("listingId".to_owned(), Json::str(listing_id)),
        ]
    };
    let (key, reason, meta, entries) = match (named, release) {
        ("marketPurchaseHold", _) => {
            require_positive("held purchase amount", amount)?;
            (
                format!("market:hold:{purchase_id}"),
                "market.purchase.held",
                ids(),
                vec![leg(own, "credit", amount), leg(pot, "debit", amount)],
            )
        }
        ("marketPurchaseRefund", _) => {
            require_positive("refund amount", amount)?;
            // The record took a whole number from 1; `refundNo` goes into the key and the meta as JavaScript writes it.
            let refund_no = count(input, "refundNo");
            let mut meta = ids();
            meta.push(("refundNo".to_owned(), refund_no.clone()));
            (
                format!("market:refund:{purchase_id}:{}", refund_no.compact()),
                "market.purchase.refunded",
                meta,
                vec![leg(pot, "credit", amount), leg(own, "debit", amount)],
            )
        }
        (_, Some((held, refunded))) => {
            require_positive("release amount", amount)?;
            let (bps, bps_json) = commission_bps(input)?;
            require_positive("held amount", held)?;
            if refunded < Amount::ZERO {
                return Err("refunded amount must be zero or more".to_owned());
            }
            if amount.checked_add(refunded) != Some(held) {
                return Err("market.release_remainder: a held purchase is released for exactly what is left (held minus refunded)".to_owned());
            }
            let vendor_user_id = js_trim(field(input, "vendorUserId"));
            if vendor_user_id == buyer_id {
                return Err("buyer and vendor must be different users".to_owned());
            }
            let commission = mul_ratio(amount, bps, 10_000, Rounding::Floor);
            let vendor_net = amount - commission;
            let mut entries = vec![
                leg(pot, "credit", amount),
                leg(
                    available("user", vendor_user_id, asset_id),
                    "debit",
                    vendor_net,
                ),
            ];
            if commission > Amount::ZERO {
                entries.push(leg(
                    house_fees_account("market", asset_id),
                    "debit",
                    commission,
                ));
            }
            let mut meta = ids();
            meta.push(("commissionBps".to_owned(), bps_json));
            meta.push(("commission".to_owned(), scaled_text(commission)));
            meta.push(("vendorNet".to_owned(), scaled_text(vendor_net)));
            (
                format!("market:release:{purchase_id}"),
                "market.purchase.released",
                meta,
                entries,
            )
        }
        _ => return Err(format!("{named} is not a held market purchase recipe")),
    };
    Ok(Request {
        idempotency_key: key,
        module: "market".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

// ── svc-trade's builder fees and own-funds sweep (`builder-fee.ts`, `own-funds.ts`) ──────────────────────────────────

/// `builder-fee.ts` `requireAmount`.
fn builder_fee_amount(label: &str, amount: Amount) -> Result<(), String> {
    if amount <= Amount::ZERO {
        return Err(format!(
            "{label} must be above zero; a fill with no builder fee posts nothing"
        ));
    }
    Ok(())
}

/// `builderFeeEarn` (house builder-fee revenue up, what the venue owes us down, keyed on the venue, the account and the
/// venue's fill id) and `builderFeeReceive` (one claim the venue paid us: the receivable back up, our builder account
/// at the venue down, keyed on the venue's claim id), the amount made the recipe's number first. The record took the
/// venue, account, fill and claim ids by the recipe's own patterns, so only the amount, the asset and the user remain
/// for the recipe to refuse.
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
            Leg::available("user", user_id, asset_id, "debit", amount),
            leg(receivable, "credit", amount),
        ],
    })
}

/// `ownFundsMove`: our own money leaving one named place and arriving at another, keyed by the outside record of the
/// move; the source comes down by what arrived and every cost the record names, each cost to its own account. The
/// amount and each cost are made the recipe's numbers first, and their total must fit the book.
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
    // The record took the reference without spaces (`REFERENCE`), and each place's id by `PLACE_ID`.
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
        // The record took the kind from the two the recipe names, and `paidTo` by `PLACE_ID`.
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

// ── svc-trade's copy fee share on a venue copy (`fee-share-owed.ts`) ─────────────────────────────────────────────────

/// `trade:fee-share-budget:<venueId>`: collected builder-fee revenue set aside for one venue's fee shares.
fn fee_share_budget(venue_id: &str, asset_id: &str) -> Json {
    available(
        "module",
        &format!("trade:fee-share-budget:{venue_id}"),
        asset_id,
    )
}

/// `fee-share-owed.ts` `requirePositive`.
fn fee_share_positive(name: &str, value: Amount) -> Result<(), String> {
    if value <= Amount::ZERO {
        return Err(format!("{name} must be above zero"));
    }
    Ok(())
}

/// `feeShareBudgetFund`: house builder-fee revenue into one venue's fee-share budget, keyed by the venue's claim that
/// brought it in, never more than that claim (`FeeShareOverClaimError`, its own code). The record took the venue and
/// claim ids by the recipe's own patterns, so only the asset and the amounts remain for the recipe to refuse.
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

/// `feeShareOwe`: one venue's fee-share budget into what we owe one lead trader or affiliate for one fill, keyed by the
/// fill's Earn key and the recipient. Refused while the owner's rate is unset (`FeeShareRateUnsetError`), above the rate
/// on the fill's fee, and when the shares on the fill would pass the fee (`FeeShareExceededError`), each with its own
/// code. The record took the venue, account and fill ids, the recipient and the rate's bounds, so the asset and the
/// amounts remain for the recipe to refuse.
fn fee_share_owe(input: &Json) -> Result<Request, Failure> {
    let invalid = |why: String| input_invalid("feeShareOwe", &why);
    let amount = parse_amount(field(input, "amount")).map_err(invalid)?;
    let shared_so_far = parse_amount(field(input, "sharedSoFarOnFill")).map_err(invalid)?;
    // What would be shared on the fill must fit the book, as every amount the door takes does.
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
    // The record took a whole number in 0..=10000 or null; null is the owner's rate unset.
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

// ── svc-trade's house-maker quotes (`recipes/index.ts`: OTC and the market maker's seed book) ─────────────────────────

/// `orderHoldAccount(userId, assetId, orderId)`: the customer's `hold`, purpose `order:<orderId>`.
fn order_hold_account(user_id: &str, asset_id: &str, order_id: &str) -> Json {
    purposed(
        "user",
        user_id,
        asset_id,
        "hold",
        &format!("order:{order_id}"),
    )
}

/// `marketMaker(assetId)`: the house maker's available inventory.
fn market_maker(asset_id: &str) -> Json {
    available("house", "market-maker", asset_id)
}

/// `marketMakerOrderHoldAccount(assetId, orderId)`: the house maker's `hold`, purpose `order:<orderId>`.
fn market_maker_order_hold_account(asset_id: &str, order_id: &str) -> Json {
    purposed(
        "house",
        "market-maker",
        asset_id,
        "hold",
        &format!("order:{order_id}"),
    )
}

/// `orderHold` (the customer's available into the hold for one order, keyed `order.hold:<orderId>`) and
/// `orderHoldRelease` (back out, keyed `order.release:<orderId>:<sequence>`). The record took the order and user ids as
/// lowercase UUIDs, so only the amount remains for the recipe to refuse.
fn order_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = named == "orderHoldRelease";
    require_positive(
        if release {
            "order release amount"
        } else {
            "order hold amount"
        },
        amount,
    )?;
    let order_id = field(input, "orderId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let meta = vec![("orderId".to_owned(), Json::str(order_id))];
    let customer = available("user", user_id, asset_id);
    let hold = order_hold_account(user_id, asset_id, order_id);
    if release {
        return Ok(Request {
            idempotency_key: format!(
                "order.release:{order_id}:{}",
                count(input, "sequence").compact()
            ),
            module: "trade".to_owned(),
            reason: "order.hold.released".to_owned(),
            meta,
            entries: vec![leg(hold, "credit", amount), leg(customer, "debit", amount)],
        });
    }
    Ok(Request {
        idempotency_key: format!("order.hold:{order_id}"),
        module: "trade".to_owned(),
        reason: "order.hold".to_owned(),
        meta,
        entries: vec![leg(customer, "credit", amount), leg(hold, "debit", amount)],
    })
}

/// `buybackOrderHold` (the rewards engine's available into its own hold for one buyback IOC order, keyed
/// `order.hold.buyback:<orderId>`) and `buybackOrderHoldRelease` (back out, keyed
/// `order.release.buyback:<orderId>:<sequence>`). The record took the order id as a lowercase UUID and the asset with no
/// space, so only the amount remains for the recipe to refuse.
fn buyback_order_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = named == "buybackOrderHoldRelease";
    require_positive(
        if release {
            "buyback order release amount"
        } else {
            "buyback order hold amount"
        },
        amount,
    )?;
    let order_id = field(input, "orderId");
    let asset_id = field(input, "quoteAsset");
    let meta = vec![
        ("orderId".to_owned(), Json::str(order_id)),
        ("house".to_owned(), Json::str("buyback")),
    ];
    let engine = rewards_engine(asset_id);
    let hold = purposed(
        "house",
        "rewards-engine",
        asset_id,
        "hold",
        &format!("order:{order_id}"),
    );
    if release {
        return Ok(Request {
            idempotency_key: format!(
                "order.release.buyback:{order_id}:{}",
                count(input, "sequence").compact()
            ),
            module: "trade".to_owned(),
            reason: "order.hold.buyback.released".to_owned(),
            meta,
            entries: vec![leg(hold, "credit", amount), leg(engine, "debit", amount)],
        });
    }
    Ok(Request {
        idempotency_key: format!("order.hold.buyback:{order_id}"),
        module: "trade".to_owned(),
        reason: "order.hold.buyback".to_owned(),
        meta,
        entries: vec![leg(engine, "credit", amount), leg(hold, "debit", amount)],
    })
}

/// `marketMakerOrderHold` (the house maker's available into the hold for one of its orders, keyed
/// `order.hold.mm:<orderId>`) and `marketMakerOrderHoldRelease` (back out, keyed `order.release.mm:<orderId>:<sequence>`).
fn market_maker_order_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = named == "marketMakerOrderHoldRelease";
    require_positive(
        if release {
            "mm order release amount"
        } else {
            "mm order hold amount"
        },
        amount,
    )?;
    let order_id = field(input, "orderId");
    let asset_id = field(input, "assetId");
    let meta = vec![
        ("orderId".to_owned(), Json::str(order_id)),
        ("house".to_owned(), Json::str("market-maker")),
    ];
    let inventory = market_maker(asset_id);
    let hold = market_maker_order_hold_account(asset_id, order_id);
    if release {
        return Ok(Request {
            idempotency_key: format!(
                "order.release.mm:{order_id}:{}",
                count(input, "sequence").compact()
            ),
            module: "trade".to_owned(),
            reason: "order.hold.mm.released".to_owned(),
            meta,
            entries: vec![leg(hold, "credit", amount), leg(inventory, "debit", amount)],
        });
    }
    Ok(Request {
        idempotency_key: format!("order.hold.mm:{order_id}"),
        module: "trade".to_owned(),
        reason: "order.hold.mm".to_owned(),
        meta,
        entries: vec![leg(inventory, "credit", amount), leg(hold, "debit", amount)],
    })
}

/// A fill fee in basis points the record took (a whole number in 0..=9999), and the number as it was sent.
fn fill_fee_bps(input: &Json, name: &str) -> Result<(i128, Json), String> {
    let given = count(input, name);
    match &given {
        Json::Number(n) if n.fract() == 0.0 && (0.0..=9_999.0).contains(n) => {
            (0..=9_999_i128).find(|b| (*b as f64) == *n)
        }
        _ => None,
    }
    .map(|bps| (bps, given.clone()))
    .ok_or_else(|| {
        format!(
            "bps must be a non-negative integer, got {}",
            given.compact()
        )
    })
}

/// `marketMakerMakerFill`: a customer takes the house maker's quote. What the taker pays leaves its order hold to the
/// house maker's inventory, less the maker's fee; what the house pays leaves its order hold to the customer, less the
/// taker's fee; each fee rounded up to `trade`'s fee pot, and no fee leg at zero. A fee that leaves a side nothing is
/// refused. Keyed `trade.fill.mm-maker:<fillId>`.
fn market_maker_maker_fill(input: &Json) -> Result<Request, String> {
    let qty = parse_amount(field(input, "qty"))?;
    let quote_amount = parse_amount(field(input, "quoteAmount"))?;
    require_positive("fill qty", qty)?;
    require_positive("fill quote amount", quote_amount)?;
    let taker_buys = field(input, "takerSide") == "buy";
    let base = field(input, "baseAsset");
    let quote = field(input, "quoteAsset");
    let (taker_pays_asset, taker_pays) = if taker_buys {
        (quote, quote_amount)
    } else {
        (base, qty)
    };
    let (maker_pays_asset, maker_pays) = if taker_buys {
        (base, qty)
    } else {
        (quote, quote_amount)
    };
    let (taker_bps, taker_bps_sent) = fill_fee_bps(input, "takerFeeBps")?;
    let (maker_bps, maker_bps_sent) = fill_fee_bps(input, "makerFeeBps")?;
    let taker_fee = mul_ratio(maker_pays, taker_bps, 10_000, Rounding::Ceil);
    let maker_fee = mul_ratio(taker_pays, maker_bps, 10_000, Rounding::Ceil);
    let taker_receives = maker_pays - taker_fee;
    let maker_receives = taker_pays - maker_fee;
    if taker_receives <= Amount::ZERO || maker_receives <= Amount::ZERO {
        return Err("Fee exceeds fill value — check fee bps configuration".to_owned());
    }
    let fill_id = field(input, "fillId");
    let taker_id = field(input, "takerId");
    let maker_order_id = field(input, "makerOrderId");
    let taker_order_id = field(input, "takerOrderId");
    let mut entries = vec![
        leg(
            order_hold_account(taker_id, taker_pays_asset, taker_order_id),
            "credit",
            taker_pays,
        ),
        leg(market_maker(taker_pays_asset), "debit", maker_receives),
    ];
    if maker_fee > Amount::ZERO {
        entries.push(house_fees("trade", taker_pays_asset, "debit", maker_fee));
    }
    entries.push(leg(
        market_maker_order_hold_account(maker_pays_asset, maker_order_id),
        "credit",
        maker_pays,
    ));
    entries.push(leg(
        available("user", taker_id, maker_pays_asset),
        "debit",
        taker_receives,
    ));
    if taker_fee > Amount::ZERO {
        entries.push(house_fees("trade", maker_pays_asset, "debit", taker_fee));
    }
    let mut meta = vec![
        ("fillId".to_owned(), Json::str(fill_id)),
        ("takerSide".to_owned(), Json::str(field(input, "takerSide"))),
        ("makerFeeBps".to_owned(), maker_bps_sent),
        ("takerFeeBps".to_owned(), taker_bps_sent),
        ("makerOrderId".to_owned(), Json::str(maker_order_id)),
        ("takerOrderId".to_owned(), Json::str(taker_order_id)),
        ("house".to_owned(), Json::str("market-maker")),
    ];
    if let Some(product @ Json::String(_)) = input.get("product") {
        meta.push(("product".to_owned(), product.clone()));
    }
    Ok(Request {
        idempotency_key: format!("trade.fill.mm-maker:{fill_id}"),
        module: "trade".to_owned(),
        reason: "trade.fill.mm_maker".to_owned(),
        meta,
        entries,
    })
}

// ── svc-trade's spot fills (`recipes/index.ts` `tradeFill`, `fill-rebate.ts`, `buyback.ts` `buybackTakerFill`) ────────────

/// `tradeFill`: two customers' orders matched on the book. What the taker pays leaves the taker order's hold to the
/// maker, less the maker's fee; what the maker pays leaves the maker order's hold to the taker, less the taker's fee; each
/// fee rounded up to `trade`'s fee pot, and no fee leg at zero. A fee that leaves a side nothing is refused. Keyed
/// `trade.fill:<fillId>`.
fn trade_fill(input: &Json) -> Result<Request, String> {
    let qty = parse_amount(field(input, "qty"))?;
    let quote_amount = parse_amount(field(input, "quoteAmount"))?;
    require_positive("fill qty", qty)?;
    require_positive("fill quote amount", quote_amount)?;
    let taker_buys = field(input, "takerSide") == "buy";
    let base = field(input, "baseAsset");
    let quote = field(input, "quoteAsset");
    let (taker_pays_asset, taker_pays) = if taker_buys {
        (quote, quote_amount)
    } else {
        (base, qty)
    };
    let (maker_pays_asset, maker_pays) = if taker_buys {
        (base, qty)
    } else {
        (quote, quote_amount)
    };
    let (taker_bps, taker_bps_sent) = fill_fee_bps(input, "takerFeeBps")?;
    let (maker_bps, maker_bps_sent) = fill_fee_bps(input, "makerFeeBps")?;
    let taker_fee = mul_ratio(maker_pays, taker_bps, 10_000, Rounding::Ceil);
    let maker_fee = mul_ratio(taker_pays, maker_bps, 10_000, Rounding::Ceil);
    let taker_receives = maker_pays - taker_fee;
    let maker_receives = taker_pays - maker_fee;
    if taker_receives <= Amount::ZERO || maker_receives <= Amount::ZERO {
        return Err("Fee exceeds fill value — check fee bps configuration".to_owned());
    }
    let fill_id = field(input, "fillId");
    let maker_id = field(input, "makerId");
    let taker_id = field(input, "takerId");
    let maker_order_id = field(input, "makerOrderId");
    let taker_order_id = field(input, "takerOrderId");
    let mut entries = vec![
        leg(
            order_hold_account(taker_id, taker_pays_asset, taker_order_id),
            "credit",
            taker_pays,
        ),
        leg(
            available("user", maker_id, taker_pays_asset),
            "debit",
            maker_receives,
        ),
    ];
    if maker_fee > Amount::ZERO {
        entries.push(house_fees("trade", taker_pays_asset, "debit", maker_fee));
    }
    entries.push(leg(
        order_hold_account(maker_id, maker_pays_asset, maker_order_id),
        "credit",
        maker_pays,
    ));
    entries.push(leg(
        available("user", taker_id, maker_pays_asset),
        "debit",
        taker_receives,
    ));
    if taker_fee > Amount::ZERO {
        entries.push(house_fees("trade", maker_pays_asset, "debit", taker_fee));
    }
    Ok(Request {
        idempotency_key: format!("trade.fill:{fill_id}"),
        module: "trade".to_owned(),
        reason: "trade.fill".to_owned(),
        meta: vec![
            ("fillId".to_owned(), Json::str(fill_id)),
            ("takerSide".to_owned(), Json::str(field(input, "takerSide"))),
            ("makerFeeBps".to_owned(), maker_bps_sent),
            ("takerFeeBps".to_owned(), taker_bps_sent),
            ("makerOrderId".to_owned(), Json::str(maker_order_id)),
            ("takerOrderId".to_owned(), Json::str(taker_order_id)),
        ],
        entries,
    })
}

/// `tradeFillMakerRebate`: the fill's own inputs and the maker's rebate rate, paid from `trade`'s fee pot to the maker in
/// the asset the maker paid, rounded down. A rate of 0, a maker fee other than 0, a rate not below the taker fee, or a
/// rebate that rounds to nothing is refused. Keyed `trade.fill.rebate:<fillId>`; the ledger books it only against the
/// posted `trade.fill:<fillId>`.
fn trade_fill_maker_rebate(input: &Json) -> Result<Request, String> {
    let qty = parse_amount(field(input, "qty"))?;
    let quote_amount = parse_amount(field(input, "quoteAmount"))?;
    let (rebate_bps, rebate_bps_sent) = fill_fee_bps(input, "makerRebateBps")?;
    let (taker_bps, taker_bps_sent) = fill_fee_bps(input, "takerFeeBps")?;
    let (maker_bps, _) = fill_fee_bps(input, "makerFeeBps")?;
    if rebate_bps == 0 {
        return Err("A maker rebate of 0 bps is no rebate".to_owned());
    }
    if maker_bps != 0 {
        return Err("A maker rebate needs a maker fee of 0 bps".to_owned());
    }
    if rebate_bps >= taker_bps {
        return Err("A maker rebate must be below the taker fee on the same fill".to_owned());
    }
    if qty <= Amount::ZERO || quote_amount <= Amount::ZERO {
        return Err("fill qty and quote amount must be positive".to_owned());
    }
    let taker_buys = field(input, "takerSide") == "buy";
    let (asset_id, paid) = if taker_buys {
        (field(input, "baseAsset"), qty)
    } else {
        (field(input, "quoteAsset"), quote_amount)
    };
    let rebate = mul_ratio(paid, rebate_bps, 10_000, Rounding::Floor);
    if rebate <= Amount::ZERO {
        return Err("This maker rebate rounds to nothing on this fill; post none".to_owned());
    }
    let fill_id = field(input, "fillId");
    let maker_id = field(input, "makerId");
    Ok(Request {
        idempotency_key: format!("trade.fill.rebate:{fill_id}"),
        module: "trade".to_owned(),
        reason: "trade.fill.rebate".to_owned(),
        meta: vec![
            ("fillId".to_owned(), Json::str(fill_id)),
            (
                "makerOrderId".to_owned(),
                Json::str(field(input, "makerOrderId")),
            ),
            ("makerRebateBps".to_owned(), rebate_bps_sent),
            ("takerFeeBps".to_owned(), taker_bps_sent),
            ("makerRebate".to_owned(), scaled_text(rebate)),
        ],
        entries: vec![
            house_fees("trade", asset_id, "credit", rebate),
            leg(available("user", maker_id, asset_id), "debit", rebate),
        ],
    })
}

/// `buybackTakerFill`: the token buyback's IOC order takes a customer's resting ask. Quote leaves the buyback order's
/// hold: the maker receives it less the maker fee (rounded up, to `trade`'s fee pot, no leg at zero). Base leaves the
/// maker's order hold into the rewards engine in full. Two equal assets, or a fee that leaves the maker nothing, are
/// refused. Keyed `trade.fill.buyback:<fillId>`.
fn buyback_taker_fill(input: &Json) -> Result<Request, String> {
    let qty = parse_amount(field(input, "qty"))?;
    let quote_amount = parse_amount(field(input, "quoteAmount"))?;
    require_positive("fill qty", qty)?;
    require_positive("fill quote amount", quote_amount)?;
    let (maker_bps, maker_bps_sent) = fill_fee_bps(input, "makerFeeBps")?;
    let base = field(input, "baseAsset");
    let quote = field(input, "quoteAsset");
    if base == quote {
        return Err("A buyback fill needs two different assets".to_owned());
    }
    let maker_fee = mul_ratio(quote_amount, maker_bps, 10_000, Rounding::Ceil);
    let maker_receives = quote_amount - maker_fee;
    if maker_receives <= Amount::ZERO {
        return Err("Fee exceeds fill value — check fee bps configuration".to_owned());
    }
    let fill_id = field(input, "fillId");
    let maker_id = field(input, "makerId");
    let maker_order_id = field(input, "makerOrderId");
    let taker_order_id = field(input, "takerOrderId");
    let mut entries = vec![
        leg(
            purposed(
                "house",
                "rewards-engine",
                quote,
                "hold",
                &format!("order:{taker_order_id}"),
            ),
            "credit",
            quote_amount,
        ),
        leg(available("user", maker_id, quote), "debit", maker_receives),
    ];
    if maker_fee > Amount::ZERO {
        entries.push(house_fees("trade", quote, "debit", maker_fee));
    }
    entries.push(leg(
        order_hold_account(maker_id, base, maker_order_id),
        "credit",
        qty,
    ));
    entries.push(leg(rewards_engine(base), "debit", qty));
    Ok(Request {
        idempotency_key: format!("trade.fill.buyback:{fill_id}"),
        module: "trade".to_owned(),
        reason: "trade.fill.buyback".to_owned(),
        meta: vec![
            ("fillId".to_owned(), Json::str(fill_id)),
            ("takerSide".to_owned(), Json::str("buy")),
            ("makerFeeBps".to_owned(), maker_bps_sent),
            ("takerFeeBps".to_owned(), Json::Number(0.0)),
            ("makerOrderId".to_owned(), Json::str(maker_order_id)),
            ("takerOrderId".to_owned(), Json::str(taker_order_id)),
            ("house".to_owned(), Json::str("buyback")),
        ],
        entries,
    })
}

// ── svc-trade's futures insurance fund (`recipes/index.ts` `futuresInsuranceTopup`) ─────────────────────────────────────

/// `futuresInsuranceTopup`: `trade`'s fee pot into the futures insurance fund, keyed `futures.insurance.topup:<topupId>`.
/// The record took the id (at most 128, no spaces) and the asset, so only the amount remains for the recipe to refuse.
fn futures_insurance_topup(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("insurance topup amount", amount)?;
    let topup_id = field(input, "topupId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("futures.insurance.topup:{topup_id}"),
        module: "trade".to_owned(),
        reason: "futures.insurance.topup".to_owned(),
        meta: vec![("topupId".to_owned(), Json::str(topup_id))],
        entries: vec![
            house_fees("trade", asset_id, "credit", amount),
            leg(
                available("house", "insurance-fund", asset_id),
                "debit",
                amount,
            ),
        ],
    })
}

// ── svc-trade's futures payout (`recipes/index.ts` `futuresRealizeProfit`) ─────────────────────────────────────────────

/// `futuresRealizeProfit`: the clearing pot (`house:futures-loss`) into the winner's available, keyed
/// `futures.profit:<profitId>`. The meta's amount is the recipe's bigint as text: the scaled integer, not the decimal.
fn futures_realize_profit(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("futures realized profit", amount)?;
    let profit_id = field(input, "profitId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("futures.profit:{profit_id}"),
        module: "trade".to_owned(),
        reason: "futures.profit.realized".to_owned(),
        meta: vec![
            (
                "positionId".to_owned(),
                Json::str(field(input, "positionId")),
            ),
            ("amount".to_owned(), scaled_text(amount)),
        ],
        entries: vec![
            leg(
                available("house", "futures-loss", asset_id),
                "credit",
                amount,
            ),
            leg(available("user", user_id, asset_id), "debit", amount),
        ],
    })
}

// ── svc-trade's futures close legs (`recipes/index.ts` `futuresRealizeLoss`, `futuresMarginRelease`) ─────────────────────

/// `positionCollateralAccount(userId, assetId, positionId)`: the owner's own `collateral`, purpose `position:<id>`.
fn position_collateral(user_id: &str, asset_id: &str, position_id: &str) -> Json {
    purposed(
        "user",
        user_id,
        asset_id,
        "collateral",
        &format!("position:{position_id}"),
    )
}

/// `futuresRealizeLoss`: the position's margin pot (`fromMargin`) and the insurance fund (`fromInsurance`) into the
/// clearing pot (`house:futures-loss`), keyed `futures.loss:<lossId>`. A zero leg is left out; a zero total is refused.
/// The meta's amounts are the recipe's bigints as text: the scaled integers, not the decimals.
fn futures_realize_loss(input: &Json) -> Result<Request, String> {
    let from_margin = parse_amount(field(input, "fromMargin"))?;
    let from_insurance = parse_amount(field(input, "fromInsurance"))?;
    if from_margin < Amount::ZERO || from_insurance < Amount::ZERO {
        return Err("futures loss legs must be non-negative".to_owned());
    }
    // The recipe adds the legs as bigints and leaves a total past the book to `post`'s own input, which refuses any
    // entry past numeric(38,18) with the same message whatever its value: a saturated sum is refused there too.
    let total = from_margin.saturating_add(from_insurance);
    require_positive("futures realized loss total", total)?;
    let position_id = field(input, "positionId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let mut entries = Vec::new();
    if from_margin > Amount::ZERO {
        entries.push(leg(
            position_collateral(user_id, asset_id, position_id),
            "credit",
            from_margin,
        ));
    }
    if from_insurance > Amount::ZERO {
        entries.push(leg(
            available("house", "insurance-fund", asset_id),
            "credit",
            from_insurance,
        ));
    }
    entries.push(leg(
        available("house", "futures-loss", asset_id),
        "debit",
        total,
    ));
    Ok(Request {
        idempotency_key: format!("futures.loss:{}", field(input, "lossId")),
        module: "trade".to_owned(),
        reason: "futures.loss.realized".to_owned(),
        meta: vec![
            ("positionId".to_owned(), Json::str(position_id)),
            ("fromMargin".to_owned(), scaled_text(from_margin)),
            ("fromInsurance".to_owned(), scaled_text(from_insurance)),
        ],
        entries,
    })
}

/// `futuresMarginRelease`: the position's margin pot back to its owner's available, and a closing fill's fee, if any,
/// into `trade`'s fee pot in the same post, keyed `futures.margin.release:<positionId>:<releaseId>`. With no fee the
/// amount must be positive; with a fee it may be zero, and that leg is left out.
fn futures_margin_release(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let fee = match input.get("fee") {
        Some(Json::String(s)) => parse_amount(s)?,
        _ => Amount::ZERO,
    };
    if fee < Amount::ZERO {
        return Err("futures margin release fee must not be negative".to_owned());
    }
    if fee == Amount::ZERO {
        require_positive("futures margin release amount", amount)?;
    } else if amount < Amount::ZERO {
        return Err("futures margin release amount must not be negative".to_owned());
    }
    let position_id = field(input, "positionId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let mut meta = vec![("positionId".to_owned(), Json::str(position_id))];
    if fee > Amount::ZERO {
        meta.push(("fee".to_owned(), scaled_text(fee)));
    }
    let mut entries = vec![leg(
        position_collateral(user_id, asset_id, position_id),
        "credit",
        // Past the book, `post`'s own input refuses it, as it does the recipe's bigint sum.
        amount.saturating_add(fee),
    )];
    if amount > Amount::ZERO {
        entries.push(leg(available("user", user_id, asset_id), "debit", amount));
    }
    if fee > Amount::ZERO {
        entries.push(house_fees("trade", asset_id, "debit", fee));
    }
    Ok(Request {
        idempotency_key: format!(
            "futures.margin.release:{position_id}:{}",
            field(input, "releaseId")
        ),
        module: "trade".to_owned(),
        reason: "futures.margin.release".to_owned(),
        meta,
        entries,
    })
}

// ── svc-trade's futures margin (`recipes/index.ts` `futuresMarginLock`, `futuresMarginAdd`; `futures-order-margin.ts`) ──

/// `futuresMarginLock` (the owner's available into the position's pot, keyed `futures.margin.lock:<positionId>`) and
/// `futuresMarginAdd` (the same pot topped up, keyed `futures.margin.add:<positionId>:<sequence>`, the sequence at least 1).
fn futures_margin_lock(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let add = named == "futuresMarginAdd";
    require_positive(
        if add {
            "futures margin add amount"
        } else {
            "futures margin lock amount"
        },
        amount,
    )?;
    let position_id = field(input, "positionId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let entries = vec![
        leg(available("user", user_id, asset_id), "credit", amount),
        leg(
            position_collateral(user_id, asset_id, position_id),
            "debit",
            amount,
        ),
    ];
    let mut meta = vec![("positionId".to_owned(), Json::str(position_id))];
    let (key, reason) = if add {
        let sequence = count(input, "sequence");
        if !matches!(sequence, Json::Number(n) if n >= 1.0) {
            return Err("futures margin add sequence must be >= 1".to_owned());
        }
        let key = format!("futures.margin.add:{position_id}:{}", sequence.compact());
        meta.push(("sequence".to_owned(), sequence));
        (key, "futures.margin.add")
    } else {
        (
            format!("futures.margin.lock:{position_id}"),
            "futures.margin.lock",
        )
    };
    Ok(Request {
        idempotency_key: key,
        module: "trade".to_owned(),
        reason: reason.to_owned(),
        meta,
        entries,
    })
}

/// `futuresOrderMarginAccount(userId, assetId, orderId)`: the owner's own `hold`, purpose `futures-order:<id>`.
fn futures_order_margin_account(user_id: &str, asset_id: &str, order_id: &str) -> Json {
    purposed(
        "user",
        user_id,
        asset_id,
        "hold",
        &format!("futures-order:{order_id}"),
    )
}

/// `futuresOrderMarginHold` (available into the order's hold, keyed `futures.order.margin.hold:<orderId>`) and
/// `futuresOrderMarginRelease` (back out, keyed `futures.order.margin.release:<orderId>:<sequence>`).
fn futures_order_margin_hold(named: &str, input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let release = named == "futuresOrderMarginRelease";
    require_positive(
        if release {
            "futures order margin release amount"
        } else {
            "futures order margin hold amount"
        },
        amount,
    )?;
    let order_id = field(input, "orderId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let customer = available("user", user_id, asset_id);
    let hold = futures_order_margin_account(user_id, asset_id, order_id);
    let mut meta = vec![("orderId".to_owned(), Json::str(order_id))];
    if release {
        let sequence = count(input, "sequence");
        meta.push(("sequence".to_owned(), sequence.clone()));
        return Ok(Request {
            idempotency_key: format!(
                "futures.order.margin.release:{order_id}:{}",
                sequence.compact()
            ),
            module: "trade".to_owned(),
            reason: "futures.order.margin.release".to_owned(),
            meta,
            entries: vec![leg(hold, "credit", amount), leg(customer, "debit", amount)],
        });
    }
    Ok(Request {
        idempotency_key: format!("futures.order.margin.hold:{order_id}"),
        module: "trade".to_owned(),
        reason: "futures.order.margin.hold".to_owned(),
        meta,
        entries: vec![leg(customer, "credit", amount), leg(hold, "debit", amount)],
    })
}

/// `futuresOrderMarginApply`: one fill's margin drawn from the order's hold through the owner's available into the
/// position's pot, and the fill's fee, if any, from the hold to `trade`'s fee pot, in one post keyed `futures.fill:<fillId>`.
/// The meta's amounts are the recipe's bigints as text; the door returns no unused part of the hold, so `released` is 0.
fn futures_order_margin_apply(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    let fee = match input.get("fee") {
        Some(Json::String(s)) => parse_amount(s)?,
        _ => Amount::ZERO,
    };
    require_positive("futures order margin apply amount", amount)?;
    if fee < Amount::ZERO {
        return Err("futures order margin apply fee must not be negative".to_owned());
    }
    let order_id = field(input, "orderId");
    let user_id = field(input, "userId");
    let asset_id = field(input, "assetId");
    let position_id = field(input, "positionId");
    let fill_id = field(input, "fillId");
    let customer = available("user", user_id, asset_id);
    let mut meta = vec![
        ("orderId".to_owned(), Json::str(order_id)),
        ("positionId".to_owned(), Json::str(position_id)),
        ("fillId".to_owned(), Json::str(fill_id)),
        ("amount".to_owned(), scaled_text(amount)),
        ("released".to_owned(), Json::str("0")),
    ];
    if fee > Amount::ZERO {
        meta.push(("fee".to_owned(), scaled_text(fee)));
    }
    let mut entries = vec![
        leg(
            futures_order_margin_account(user_id, asset_id, order_id),
            "credit",
            // Past the book, `post`'s own input refuses it, as it does the recipe's bigint sum.
            amount.saturating_add(fee),
        ),
        leg(customer.clone(), "debit", amount),
        leg(customer, "credit", amount),
        leg(
            position_collateral(user_id, asset_id, position_id),
            "debit",
            amount,
        ),
    ];
    if fee > Amount::ZERO {
        entries.push(house_fees("trade", asset_id, "debit", fee));
    }
    Ok(Request {
        idempotency_key: format!("futures.fill:{fill_id}"),
        module: "trade".to_owned(),
        reason: "futures.order.margin.applied".to_owned(),
        meta,
        entries,
    })
}

// ── svc-trade's funding (`recipes/index.ts` `futuresFundingPay`) ──────────────────────────────────────────────────────

/// `futuresFundingPay`: one funding period's payment out of the payer position's pot into the payee's available, keyed
/// `futures.funding:<fundingId>`.
fn futures_funding_pay(input: &Json) -> Result<Request, String> {
    let amount = parse_amount(field(input, "amount"))?;
    require_positive("futures funding amount", amount)?;
    let funding_id = field(input, "fundingId");
    let payer_position_id = field(input, "payerPositionId");
    let payee_position_id = field(input, "payeePositionId");
    let asset_id = field(input, "assetId");
    Ok(Request {
        idempotency_key: format!("futures.funding:{funding_id}"),
        module: "trade".to_owned(),
        reason: "futures.funding.paid".to_owned(),
        meta: vec![
            ("fundingId".to_owned(), Json::str(funding_id)),
            ("payerPositionId".to_owned(), Json::str(payer_position_id)),
            ("payeePositionId".to_owned(), Json::str(payee_position_id)),
        ],
        entries: vec![
            leg(
                position_collateral(field(input, "payerUserId"), asset_id, payer_position_id),
                "credit",
                amount,
            ),
            leg(
                available("user", field(input, "payeeUserId"), asset_id),
                "debit",
                amount,
            ),
        ],
    })
}
