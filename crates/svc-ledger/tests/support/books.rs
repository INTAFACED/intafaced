#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::too_many_arguments,
    reason = "test fixture builders"
)]

use service_kit::json::Json;

const U1: &str = "11111111-1111-4111-8111-111111111111";
const U4: &str = "44444444-4444-4444-8444-444444444444";
const UA: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

fn acct(owner_type: &str, owner_id: &str, asset: &str, kind: &str, purpose: &str) -> Json {
    let mut fields = vec![
        ("ownerType".to_owned(), Json::str(owner_type)),
        ("ownerId".to_owned(), Json::str(owner_id)),
        ("assetId".to_owned(), Json::str(asset)),
        ("kind".to_owned(), Json::str(kind)),
    ];
    if !purpose.is_empty() {
        fields.push(("purpose".to_owned(), Json::str(purpose)));
    }
    Json::Object(fields)
}

fn av(owner_type: &str, owner_id: &str, asset: &str) -> Json {
    acct(owner_type, owner_id, asset, "available", "")
}

fn leg(account: Json, dir: &str, amount: &str) -> Json {
    Json::obj([
        ("account", account),
        ("direction", Json::str(dir)),
        ("amount", Json::str(amount)),
    ])
}

fn post(key: &str, module: &str, reason: &str, meta: Option<Json>, entries: Vec<Json>) -> Json {
    let mut fields = vec![
        ("idempotencyKey".to_owned(), Json::str(key)),
        ("module".to_owned(), Json::str(module)),
        ("reason".to_owned(), Json::str(reason)),
    ];
    if let Some(m) = meta {
        fields.push(("meta".to_owned(), m));
    }
    fields.push(("entries".to_owned(), Json::Array(entries)));
    Json::Object(fields)
}

fn deposit(
    rail: &str,
    rail_ref: &str,
    owner_type: &str,
    owner_id: &str,
    asset: &str,
    amt: &str,
) -> Json {
    post(
        &format!("deposit:{rail}:{rail_ref}"),
        "ledger",
        "deposit.credited",
        Some(Json::obj([
            ("rail", Json::str(rail)),
            ("railRef", Json::str(rail_ref)),
        ])),
        vec![
            leg(
                av("treasury", &format!("rail:{rail}"), asset),
                "credit",
                amt,
            ),
            leg(av(owner_type, owner_id, asset), "debit", amt),
        ],
    )
}

fn rkey(n: u8) -> String {
    format!("task:55555555-5555-4555-8555-55555555555{n}:{U1}:once")
}

fn rpot(n: u8) -> String {
    format!("campaigns:lock:task.55555555-5555-4555-8555-55555555555{n}.{U1}.once")
}

fn camp_post(
    kind: &str,
    reason: &str,
    key_n: u8,
    meta_n: u8,
    meta_u: &str,
    pot_n: u8,
    to: Json,
    amt: &str,
    is_lock: bool,
) -> Json {
    let entries = if is_lock {
        vec![
            leg(av("house", "rewards-engine", "USDT"), "credit", amt),
            leg(av("module", &rpot(pot_n), "USDT"), "debit", amt),
        ]
    } else {
        vec![
            leg(av("module", &rpot(pot_n), "USDT"), "credit", amt),
            leg(to, "debit", amt),
        ]
    };
    post(
        &format!("campaigns:{kind}:{}", rkey(key_n)),
        "campaigns",
        reason,
        Some(Json::obj([
            ("rewardKey", Json::str(rkey(meta_n))),
            ("userId", Json::str(meta_u)),
        ])),
        entries,
    )
}

fn campaign_lock() -> Json {
    let lock = |n, amt| {
        camp_post(
            "lock",
            "campaigns.reward.locked",
            n,
            n,
            U1,
            n,
            av("house", "rewards-engine", "USDT"),
            amt,
            true,
        )
    };
    let unlock = |n, amt| {
        camp_post(
            "unlock",
            "campaigns.reward.unlocked",
            n,
            n,
            U1,
            n,
            av("user", U1, "USDT"),
            amt,
            false,
        )
    };
    let forfeit = |n, amt| {
        camp_post(
            "forfeit",
            "campaigns.reward.forfeited",
            n,
            n,
            U1,
            n,
            av("house", "rewards-engine", "USDT"),
            amt,
            false,
        )
    };
    Json::obj([
        (
            "setup",
            Json::Array(vec![
                deposit("test", "pot", "user", U4, "USDT", "5000"),
                post(
                    "fee:campaigns:pot",
                    "campaigns",
                    "fee.charged",
                    Some(Json::obj([("mode", Json::str("asset"))])),
                    vec![
                        leg(av("user", U4, "USDT"), "credit", "5000"),
                        leg(av("house", "fees:campaigns", "USDT"), "debit", "5000"),
                    ],
                ),
                post(
                    "token.fee.sweep:pot:campaigns:USDT",
                    "token",
                    "token.fee.swept",
                    Some(Json::obj([
                        ("windowId", Json::str("pot")),
                        ("sourceModule", Json::str("campaigns")),
                    ])),
                    vec![
                        leg(av("house", "fees:campaigns", "USDT"), "credit", "5000"),
                        leg(av("house", "rewards-engine", "USDT"), "debit", "5000"),
                    ],
                ),
            ]),
        ),
        ("lock0", lock(0, "500")),
        ("lock1", lock(1, "100")),
        ("unlock1", unlock(1, "100")),
        ("forfeit1", forfeit(1, "100")),
        ("lock2", lock(2, "100")),
        ("forfeit2", forfeit(2, "100")),
        ("lock4", lock(4, "300")),
        ("forfeit4Part", forfeit(4, "200")),
        (
            "accounts",
            Json::obj([
                ("customer", av("user", U1, "USDT")),
                ("engine", av("house", "rewards-engine", "USDT")),
                ("pot1", av("module", &rpot(1), "USDT")),
                ("pot4", av("module", &rpot(4), "USDT")),
                ("pot0", av("module", &rpot(0), "USDT")),
            ]),
        ),
        (
            "keys",
            Json::obj([
                (
                    "forfeit1",
                    Json::str(format!("campaigns:forfeit:{}", rkey(1))),
                ),
                ("lock9", Json::str(format!("campaigns:lock:{}", rkey(9)))),
            ]),
        ),
        (
            "rewardPay9",
            post(
                &format!("reward:{}", rkey(9)),
                "token",
                "campaigns.task.reward",
                Some(Json::obj([("rewardId", Json::str(rkey(9)))])),
                vec![
                    leg(av("house", "rewards-engine", "USDT"), "credit", "100"),
                    leg(av("user", U1, "USDT"), "debit", "100"),
                ],
            ),
        ),
        ("lock9", lock(9, "100")),
        ("lock6", lock(6, "100")),
        (
            "forfeit6KeyOf0",
            camp_post(
                "forfeit",
                "campaigns.reward.forfeited",
                0,
                6,
                U1,
                6,
                av("house", "rewards-engine", "USDT"),
                "100",
                false,
            ),
        ),
        (
            "forfeit6MetaOf0",
            camp_post(
                "forfeit",
                "campaigns.reward.forfeited",
                6,
                0,
                U1,
                6,
                av("house", "rewards-engine", "USDT"),
                "100",
                false,
            ),
        ),
        (
            "lock7KeyOf8",
            camp_post(
                "lock",
                "campaigns.reward.locked",
                8,
                7,
                U1,
                7,
                av("house", "rewards-engine", "USDT"),
                "100",
                true,
            ),
        ),
    ])
}

pub fn build_books() -> Json {
    let w = "0x00000000000000000000000000000000000000aa";
    let p1 = "0xabababababababababababababababababababababababababababababababab";
    let p2 = "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";
    let tw = Json::obj([
        ("kind", Json::str("treasury-wallet")),
        ("walletId", Json::str(w)),
    ]);
    let purchase = |amt: &str| {
        Json::obj([
            ("recipe", Json::str("academyPurchase")),
            (
                "input",
                Json::obj([
                    ("course", Json::str("perps-101")),
                    ("userId", Json::str(UA)),
                    ("n", Json::str("1")),
                    ("assetId", Json::str("USDC")),
                    ("amount", Json::str(amt)),
                    ("to", tw.clone()),
                    ("paymentId", Json::str(p1)),
                ]),
            ),
        ])
    };
    Json::obj([
        ("campaignLock", campaign_lock()),
        (
            "postRecipe",
            Json::obj([
                ("purchase", purchase("2.5")),
                ("purchaseOther", purchase("3")),
                ("revenue", av("house", "fees:academy", "USDC")),
                (
                    "refund",
                    Json::obj([
                        ("recipe", Json::str("academyPurchaseRefund")),
                        (
                            "input",
                            Json::obj([
                                ("course", Json::str("perps-101")),
                                ("userId", Json::str(UA)),
                                ("n", Json::str("1")),
                                ("assetId", Json::str("USDC")),
                                ("amount", Json::str("2.5")),
                                ("paymentId", Json::str(p2)),
                                ("from", tw),
                            ]),
                        ),
                    ]),
                ),
                (
                    "viaPost",
                    post(
                        &format!("academy:purchase:perps-101:{UA}:1"),
                        "academy",
                        "academy.purchase.posted",
                        Some(Json::obj([
                            ("course", Json::str("perps-101")),
                            ("userId", Json::str(UA)),
                            ("paymentId", Json::str(p1)),
                            ("to", Json::str(format!("treasury-wallet:{w}"))),
                        ])),
                        vec![
                            leg(av("house", "fees:academy", "USDC"), "debit", "2.5"),
                            leg(
                                av("treasury", &format!("treasury-wallet:{w}"), "USDC"),
                                "credit",
                                "2.5",
                            ),
                        ],
                    ),
                ),
            ]),
        ),
        (
            "staffHold",
            Json::obj([
                (
                    "deposit",
                    deposit("bank-sandbox", "ops-1", "user", UA, "USD", "1"),
                ),
                (
                    "read",
                    Json::obj([
                        ("ownerType", Json::str("user")),
                        ("ownerId", Json::str(UA)),
                        ("assetId", Json::str("USD")),
                    ]),
                ),
            ]),
        ),
        (
            "callerBinding",
            Json::obj([
                (
                    "funded",
                    deposit("test", "bind-funds", "house", "fees:builder", "USDT", "100"),
                ),
                (
                    "budgetFund",
                    post(
                        "fee-share:budget-fund:test-venue:claim-bind",
                        "trade",
                        "trade.fee_share.budget_funded",
                        Some(Json::obj([
                            ("venueId", Json::str("test-venue")),
                            ("claimId", Json::str("claim-bind")),
                            (
                                "claimKey",
                                Json::str("builder-fee-payout:test-venue:claim-bind"),
                            ),
                            ("claimAmount", Json::str("10")),
                        ])),
                        vec![
                            leg(av("house", "fees:builder", "USDT"), "credit", "10"),
                            leg(
                                av("module", "trade:fee-share-budget:test-venue", "USDT"),
                                "debit",
                                "10",
                            ),
                        ],
                    ),
                ),
                (
                    "builderFeeEarn",
                    post(
                        "builder-fee:test-venue:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:fill-bind",
                        "trade",
                        "trade.builder_fee.earned",
                        Some(Json::obj([
                            ("venueId", Json::str("test-venue")),
                            (
                                "venueAccount",
                                Json::str("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
                            ),
                            ("fillId", Json::str("fill-bind")),
                            ("userId", Json::str(UA)),
                        ])),
                        vec![
                            leg(av("house", "fees:builder", "USDT"), "debit", "1"),
                            leg(
                                av("treasury", "venue-builder-fee:test-venue", "USDT"),
                                "credit",
                                "1",
                            ),
                        ],
                    ),
                ),
                (
                    "chargeEarnTrade",
                    post(
                        "charge:earned:trade:sale-bind",
                        "trade",
                        "charge.earned",
                        Some(Json::obj([
                            ("saleId", Json::str("sale-bind")),
                            ("userId", Json::str(UA)),
                            ("perUnit", Json::str("1")),
                            ("units", Json::str("1")),
                        ])),
                        vec![
                            leg(av("house", "fees:trade", "USDT"), "debit", "1"),
                            leg(
                                av("treasury", &format!("charge-receivable:trade.{UA}"), "USDT"),
                                "credit",
                                "1",
                            ),
                        ],
                    ),
                ),
                (
                    "chargeEarnAgents",
                    post(
                        "charge:earned:agents:sale-bind",
                        "agents",
                        "charge.earned",
                        Some(Json::obj([
                            ("saleId", Json::str("sale-bind")),
                            ("userId", Json::str(UA)),
                            ("perUnit", Json::str("1")),
                            ("units", Json::str("1")),
                        ])),
                        vec![
                            leg(av("house", "fees:agents", "USDT"), "debit", "1"),
                            leg(
                                av(
                                    "treasury",
                                    &format!("charge-receivable:agents.{UA}"),
                                    "USDT",
                                ),
                                "credit",
                                "1",
                            ),
                        ],
                    ),
                ),
            ]),
        ),
    ])
}
