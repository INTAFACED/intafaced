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
const U2: &str = "22222222-2222-4222-8222-222222222222";
const U3: &str = "33333333-3333-4333-8333-333333333333";
const U4: &str = "44444444-4444-4444-8444-444444444444";
const U5: &str = "55555555-5555-4555-8555-555555555555";
const U6: &str = "66666666-6666-4666-8666-666666666666";
const U7: &str = "77777777-7777-4777-8777-777777777777";
const UA: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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

fn hold(owner_type: &str, owner_id: &str, asset: &str, purpose: &str) -> Json {
    acct(owner_type, owner_id, asset, "hold", purpose)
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

fn order_hold(user: &str, asset: &str, order_id: &str, amt: &str) -> Json {
    post(
        &format!("order.hold:{order_id}"),
        "trade",
        "order.hold",
        Some(Json::obj([("orderId", Json::str(order_id))])),
        vec![
            leg(av("user", user, asset), "credit", amt),
            leg(
                hold("user", user, asset, &format!("order:{order_id}")),
                "debit",
                amt,
            ),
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
        ("unlock2", unlock(2, "100")),
        ("lock4", lock(4, "300")),
        ("unlock4Part", unlock(4, "100")),
        ("forfeit4Part", forfeit(4, "200")),
        ("lock5", lock(5, "100")),
        (
            "unlock5ToOther",
            camp_post(
                "unlock",
                "campaigns.reward.unlocked",
                5,
                5,
                U3,
                5,
                av("user", U3, "USDT"),
                "100",
                false,
            ),
        ),
        (
            "unlock5ToOtherLeg",
            camp_post(
                "unlock",
                "campaigns.reward.unlocked",
                5,
                5,
                U1,
                5,
                av("user", U3, "USDT"),
                "100",
                false,
            ),
        ),
        (
            "accounts",
            Json::obj([
                ("customer", av("user", U1, "USDT")),
                ("other", av("user", U3, "USDT")),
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
        ("unlock3", unlock(3, "100")),
        (
            "unlock3FromOtherPot",
            camp_post(
                "unlock",
                "campaigns.reward.unlocked",
                3,
                3,
                U1,
                0,
                av("user", U1, "USDT"),
                "100",
                false,
            ),
        ),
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

fn fill_buy(id: &str, maker_fee_bps: i64) -> Json {
    let mut entries = vec![leg(
        hold("user", U1, "USDT", &format!("order:taker-{id}")),
        "credit",
        "900",
    )];
    if maker_fee_bps == 0 {
        entries.push(leg(av("user", U2, "USDT"), "debit", "900"));
    } else {
        entries.push(leg(av("user", U2, "USDT"), "debit", "899.82"));
        entries.push(leg(av("house", "fees:trade", "USDT"), "debit", "0.18"));
    }
    entries.extend([
        leg(
            hold("user", U2, "BTC", &format!("order:maker-{id}")),
            "credit",
            "1",
        ),
        leg(av("user", U1, "BTC"), "debit", "0.999"),
        leg(av("house", "fees:trade", "BTC"), "debit", "0.001"),
    ]);
    Json::Array(vec![
        deposit("test", &format!("t-{id}"), "user", U1, "USDT", "900"),
        deposit("test", &format!("m-{id}"), "user", U2, "BTC", "1"),
        order_hold(U1, "USDT", &format!("taker-{id}"), "900"),
        order_hold(U2, "BTC", &format!("maker-{id}"), "1"),
        post(
            &format!("trade.fill:{id}"),
            "trade",
            "trade.fill",
            Some(Json::obj([
                ("fillId", Json::str(id)),
                ("takerSide", Json::str("buy")),
                ("makerFeeBps", Json::int(maker_fee_bps)),
                ("takerFeeBps", Json::int(10)),
                ("makerOrderId", Json::str(format!("maker-{id}"))),
                ("takerOrderId", Json::str(format!("taker-{id}"))),
            ])),
            entries,
        ),
    ])
}

fn rebate(
    key_id: &str,
    fill_id: &str,
    order_id: &str,
    bps: i64,
    scaled: &str,
    asset: &str,
    to_user: &str,
    amt: &str,
) -> Json {
    post(
        &format!("trade.fill.rebate:{key_id}"),
        "trade",
        "trade.fill.rebate",
        Some(Json::obj([
            ("fillId", Json::str(fill_id)),
            ("makerOrderId", Json::str(order_id)),
            ("makerRebateBps", Json::int(bps)),
            ("takerFeeBps", Json::int(10)),
            ("makerRebate", Json::str(scaled)),
        ])),
        vec![
            leg(av("house", "fees:trade", asset), "credit", amt),
            leg(av("user", to_user, asset), "debit", amt),
        ],
    )
}

fn maker_rebate() -> Json {
    Json::obj([
        (
            "setup",
            Json::Array(vec![
                deposit("test", "pool-btc", "user", U3, "BTC", "1"),
                post(
                    "test.pool:btc",
                    "trade",
                    "test.pool",
                    None,
                    vec![
                        leg(av("user", U3, "BTC"), "credit", "1"),
                        leg(av("house", "fees:trade", "BTC"), "debit", "1"),
                    ],
                ),
            ]),
        ),
        ("fillF1", fill_buy("f1", 0)),
        (
            "rebateF1",
            rebate(
                "f1",
                "f1",
                "maker-f1",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0005",
            ),
        ),
        (
            "rebateNone",
            rebate(
                "f-none",
                "f-none",
                "maker-f-none",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0005",
            ),
        ),
        ("fillF2", fill_buy("f2", 0)),
        (
            "rebateF2Larger",
            rebate(
                "f2",
                "f2",
                "maker-f2",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0009",
            ),
        ),
        (
            "accounts",
            Json::obj([
                ("makerBtc", av("user", U2, "BTC")),
                ("houseBtc", av("house", "fees:trade", "BTC")),
                ("makerUsdt", av("user", U2, "USDT")),
            ]),
        ),
        ("fillF5", fill_buy("f5", 2)),
        (
            "rebateF5",
            rebate(
                "f5",
                "f5",
                "maker-f5",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0005",
            ),
        ),
        ("fillF6", fill_buy("f6", 0)),
        (
            "rebateF6KeyF1",
            rebate(
                "f1",
                "f6",
                "maker-f6",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0005",
            ),
        ),
        (
            "rebateF6OrderF1",
            rebate(
                "f6",
                "f6",
                "maker-f1",
                5,
                "500000000000000",
                "BTC",
                U2,
                "0.0005",
            ),
        ),
        ("fillF3", fill_buy("f3", 0)),
        (
            "rebateF3ToOther",
            rebate(
                "f3",
                "f3",
                "maker-f3",
                5,
                "500000000000000",
                "BTC",
                U3,
                "0.0005",
            ),
        ),
        ("fillF4", fill_buy("f4", 0)),
        (
            "rebateF4Rate",
            rebate(
                "f4",
                "f4",
                "maker-f4",
                10,
                "500000000000000",
                "BTC",
                U2,
                "0.001",
            ),
        ),
        (
            "fillF7",
            Json::Array(vec![
                deposit("test", "t-f7", "user", U1, "BTC", "1"),
                deposit("test", "m-f7", "user", U2, "USDT", "900"),
                order_hold(U1, "BTC", "taker-f7", "1"),
                order_hold(U2, "USDT", "maker-f7", "900"),
                post(
                    "trade.fill:f7",
                    "trade",
                    "trade.fill",
                    Some(Json::obj([
                        ("fillId", Json::str("f7")),
                        ("takerSide", Json::str("sell")),
                        ("makerFeeBps", Json::int(0)),
                        ("takerFeeBps", Json::int(10)),
                        ("makerOrderId", Json::str("maker-f7")),
                        ("takerOrderId", Json::str("taker-f7")),
                    ])),
                    vec![
                        leg(hold("user", U1, "BTC", "order:taker-f7"), "credit", "1"),
                        leg(av("user", U2, "BTC"), "debit", "1"),
                        leg(hold("user", U2, "USDT", "order:maker-f7"), "credit", "900"),
                        leg(av("user", U1, "USDT"), "debit", "899.1"),
                        leg(av("house", "fees:trade", "USDT"), "debit", "0.9"),
                    ],
                ),
            ]),
        ),
        (
            "rebateF7",
            rebate(
                "f7",
                "f7",
                "maker-f7",
                5,
                "450000000000000000",
                "USDT",
                U2,
                "0.45",
            ),
        ),
    ])
}

fn wmeta(rail: &str, wid: &str, fee: Option<&str>) -> Json {
    let mut fields = vec![
        ("rail".to_owned(), Json::str(rail)),
        ("withdrawalId".to_owned(), Json::str(wid)),
    ];
    if let Some(f) = fee {
        fields.push(("fee".to_owned(), Json::str(f)));
    }
    Json::Object(fields)
}

fn w_hold(user: &str, rail: &str, wid: &str, amt: &str, fee: Option<&str>) -> Json {
    post(
        &format!("withdraw.hold:{wid}"),
        "ledger",
        "withdraw.held",
        Some(wmeta(rail, wid, fee)),
        vec![
            leg(av("user", user, "USDT"), "credit", amt),
            leg(
                hold("user", user, "USDT", &format!("withdraw:{wid}")),
                "debit",
                amt,
            ),
        ],
    )
}

fn w_settle(
    user: &str,
    rail: &str,
    key_wid: &str,
    meta_wid: &str,
    hold_wid: &str,
    total: &str,
    rail_amt: &str,
    fee_meta: Option<&str>,
    fee_leg: Option<&str>,
) -> Json {
    let mut entries = vec![
        leg(
            hold("user", user, "USDT", &format!("withdraw:{hold_wid}")),
            "credit",
            total,
        ),
        leg(
            av("treasury", &format!("rail:{rail}"), "USDT"),
            "debit",
            rail_amt,
        ),
    ];
    if let Some(fl) = fee_leg {
        entries.push(leg(av("house", "fees:pay", "USDT"), "debit", fl));
    }
    post(
        &format!("withdraw.settle:{key_wid}"),
        "ledger",
        "withdraw.settled",
        Some(wmeta(rail, meta_wid, fee_meta)),
        entries,
    )
}

fn w_rev(user: &str, to_user: &str, rail: &str, wid: &str, amt: &str, fee: Option<&str>) -> Json {
    post(
        &format!("withdraw.reverse:{wid}"),
        "ledger",
        "withdraw.reversed",
        Some(wmeta(rail, wid, fee)),
        vec![
            leg(
                hold("user", user, "USDT", &format!("withdraw:{wid}")),
                "credit",
                amt,
            ),
            leg(av("user", to_user, "USDT"), "debit", amt),
        ],
    )
}

fn w_ret(
    key_wid: &str,
    meta_wid: &str,
    meta_rail: &str,
    leg_rail: &str,
    asset: &str,
    to_user: &str,
    amt: &str,
) -> Json {
    post(
        &format!("withdraw.returned:{key_wid}"),
        "ledger",
        "withdraw.returned",
        Some(wmeta(meta_rail, meta_wid, None)),
        vec![
            leg(
                av("treasury", &format!("rail:{leg_rail}"), asset),
                "credit",
                amt,
            ),
            leg(av("user", to_user, asset), "debit", amt),
        ],
    )
}

fn withdraw_fee() -> Json {
    let ids = [
        "f7:0", "f1:0", "f2:0", "f12:0", "f3:0", "f4:0", "f5:0", "f8:0", "f9:0", "f10:0", "f6:0",
        "f13:0", "f14:0",
    ];
    let funded = Json::Object(
        ids.iter()
            .map(|w| {
                (
                    (*w).to_owned(),
                    deposit(
                        "crypto-native",
                        &format!("in-{w}"),
                        "user",
                        U6,
                        "USDT",
                        "100",
                    ),
                )
            })
            .collect(),
    );
    let mut accts: Vec<(String, Json)> = ids
        .iter()
        .map(|w| {
            (
                (*w).to_owned(),
                hold("user", U6, "USDT", &format!("withdraw:{w}")),
            )
        })
        .collect();
    accts.push(("fees".to_owned(), av("house", "fees:pay", "USDT")));
    let cn = "crypto-native";
    Json::obj([
        ("holdF7", w_hold(U6, cn, "f7:0", "10", None)),
        (
            "settleF7Part",
            w_settle(U6, cn, "f7:0", "f7:0", "f7:0", "6", "6", None, None),
        ),
        ("reverseF7Part", w_rev(U6, U6, cn, "f7:0", "4", None)),
        ("funded", funded),
        ("holdF1", w_hold(U6, cn, "f1:0", "26.5", Some("1.5"))),
        (
            "settleF1",
            w_settle(
                U6,
                cn,
                "f1:0",
                "f1:0",
                "f1:0",
                "26.5",
                "25",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        ("holdF2", w_hold(U6, cn, "f2:0", "26.5", Some("1.5"))),
        (
            "wrongF2",
            Json::Array(vec![
                Json::Array(vec![
                    w_settle(U6, cn, "f2:0", "f2:0", "f2:0", "25", "25", None, None),
                    w_rev(U6, U6, cn, "f2:0", "25", None),
                ]),
                Json::Array(vec![
                    w_settle(
                        U6,
                        cn,
                        "f2:0",
                        "f2:0",
                        "f2:0",
                        "26",
                        "25",
                        Some("1"),
                        Some("1"),
                    ),
                    w_rev(U6, U6, cn, "f2:0", "26", Some("1")),
                ]),
            ]),
        ),
        ("reverseF2", w_rev(U6, U6, cn, "f2:0", "26.5", Some("1.5"))),
        ("holdF12", w_hold(U6, cn, "f12:0", "26.5", Some("1.5"))),
        (
            "reverseF12ToOther",
            w_rev(U6, U7, cn, "f12:0", "26.5", Some("1.5")),
        ),
        (
            "settleF12Sepa",
            w_settle(
                U6,
                "bank-sepa",
                "f12:0",
                "f12:0",
                "f12:0",
                "26.5",
                "25",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        ("accounts", Json::Object(accts)),
        ("holdF3NoFee", w_hold(U6, cn, "f3:0", "25", None)),
        (
            "settleF3Fee",
            w_settle(
                U6,
                cn,
                "f3:0",
                "f3:0",
                "f3:0",
                "25",
                "23.5",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        ("holdF4", w_hold(U6, cn, "f4:0", "26.5", Some("1.5"))),
        (
            "settleF4Part",
            w_settle(
                U6,
                cn,
                "f4:0",
                "f4:0",
                "f4:0",
                "21.5",
                "20",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        ("holdF5", w_hold(U6, cn, "f5:0", "26.5", Some("1.5"))),
        (
            "settleF5Skewed",
            w_settle(
                U6,
                cn,
                "f5:0",
                "f5:0",
                "f5:0",
                "26.5",
                "24.5",
                Some("1.5"),
                Some("2"),
            ),
        ),
        ("holdF8", w_hold(U6, cn, "f8:0", "26.5", Some("1.5"))),
        ("holdF9", w_hold(U6, cn, "f9:0", "26.5", Some("1.5"))),
        (
            "settleF8DrawsF9",
            w_settle(
                U6,
                cn,
                "f8:0",
                "f8:0",
                "f9:0",
                "26.5",
                "25",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        (
            "settleF8KeyF9",
            w_settle(
                U6,
                cn,
                "f9:0",
                "f8:0",
                "f8:0",
                "26.5",
                "25",
                Some("1.5"),
                Some("1.5"),
            ),
        ),
        ("holdF10", w_hold(U6, cn, "f10:0", "26.5", Some("1.5"))),
        (
            "settleF10MetaF11",
            w_settle(U6, cn, "f10:0", "f11:0", "f10:0", "25", "25", None, None),
        ),
        ("holdF6", w_hold(U6, cn, "f6:0", "26.5", Some("1.5"))),
        ("holdF13Plain", w_hold(U6, cn, "f13:0", "26.5", None)),
        ("holdF13Fee", w_hold(U6, cn, "f13:0", "26.5", Some("1.5"))),
        (
            "holdF13Sepa",
            w_hold(U6, "bank-sepa", "f13:0", "26.5", None),
        ),
        ("holdF14Fee", w_hold(U6, cn, "f14:0", "26.5", Some("1.5"))),
        ("holdF14Plain", w_hold(U6, cn, "f14:0", "26.5", None)),
    ])
}

fn settled_w(wid: &str) -> Json {
    let cn = "crypto-native";
    Json::Array(vec![
        deposit(cn, &format!("in-{wid}"), "user", U4, "USDT", "100"),
        w_hold(U4, cn, wid, "40", None),
        w_settle(U4, cn, wid, wid, wid, "40", "40", None, None),
    ])
}

fn withdraw_return() -> Json {
    let cn = "crypto-native";
    Json::obj([
        (
            "setup",
            Json::Array(vec![deposit(cn, "other-in", "user", U5, "USDT", "1000")]),
        ),
        ("settledW1", settled_w("w1:0")),
        ("returnW1", w_ret("w1:0", "w1:0", cn, cn, "USDT", U4, "40")),
        ("settledW2", settled_w("w2:0")),
        (
            "returnW2More",
            w_ret("w2:0", "w2:0", cn, cn, "USDT", U4, "40.000001"),
        ),
        (
            "returnW2Part",
            w_ret("w2:0", "w2:0", cn, cn, "USDT", U4, "15"),
        ),
        ("settledW4", settled_w("w4:0")),
        (
            "returnW4ToOther",
            w_ret("w4:0", "w4:0", cn, cn, "USDT", U5, "40"),
        ),
        (
            "accounts",
            Json::obj([
                ("user", av("user", U4, "USDT")),
                ("other", av("user", U5, "USDT")),
            ]),
        ),
        ("settledW5", settled_w("w5:0")),
        (
            "otherUsdc",
            deposit(cn, "other-usdc", "user", U5, "USDC", "100"),
        ),
        (
            "returnW5Usdc",
            w_ret("w5:0", "w5:0", cn, cn, "USDC", U4, "40"),
        ),
        (
            "returnW5Card",
            w_ret(
                "w5:0",
                "w5:0",
                "card-sandbox",
                "card-sandbox",
                "USDT",
                U4,
                "40",
            ),
        ),
        (
            "returnW5Boundary",
            w_ret("w5:0", "w5:0", cn, "card-sandbox", "USDT", U4, "40"),
        ),
        (
            "settledFee",
            Json::Array(vec![
                deposit(cn, "in-w-fee:0", "user", U4, "USDT", "100"),
                w_hold(U4, cn, "w-fee:0", "26.5", Some("1.5")),
                w_settle(
                    U4,
                    cn,
                    "w-fee:0",
                    "w-fee:0",
                    "w-fee:0",
                    "26.5",
                    "25",
                    Some("1.5"),
                    Some("1.5"),
                ),
            ]),
        ),
        (
            "returnFeeWhole",
            w_ret("w-fee:0", "w-fee:0", cn, cn, "USDT", U4, "26.5"),
        ),
        (
            "returnFeeRail",
            w_ret("w-fee:0", "w-fee:0", cn, cn, "USDT", U4, "25"),
        ),
        ("w3Deposit", deposit(cn, "in-w3", "user", U4, "USDT", "100")),
        ("w3Hold", w_hold(U4, cn, "w3:0", "40", None)),
        ("w3Reverse", w_rev(U4, U4, cn, "w3:0", "40", None)),
        ("returnW3", w_ret("w3:0", "w3:0", cn, cn, "USDT", U4, "40")),
        (
            "returnNone",
            w_ret("w-none:0", "w-none:0", cn, cn, "USDT", U4, "40"),
        ),
        ("settledW6", settled_w("w6:0")),
        (
            "returnW6KeyW1",
            w_ret("w1:0", "w6:0", cn, cn, "USDT", U4, "40"),
        ),
        (
            "returnW6MetaW1",
            w_ret("w6:0", "w1:0", cn, cn, "USDT", U4, "40"),
        ),
    ])
}

fn buyback_set(tag: &str) -> Json {
    let oid = format!("bb-{tag}");
    let ask_id = format!("bb-{tag}-ask");
    let bb_hold = post(
        &format!("order.hold.buyback:{oid}"),
        "trade",
        "order.hold.buyback",
        Some(Json::obj([
            ("orderId", Json::str(&oid)),
            ("house", Json::str("buyback")),
        ])),
        vec![
            leg(av("house", "rewards-engine", "USDT"), "credit", "10"),
            leg(
                hold("house", "rewards-engine", "USDT", &format!("order:{oid}")),
                "debit",
                "10",
            ),
        ],
    );
    Json::obj([
        (
            "bodies",
            Json::obj([
                ("buybackOrderHold", bb_hold.clone()),
                (
                    "buybackOrderHoldRelease",
                    post(
                        &format!("order.release.buyback:{oid}:0"),
                        "trade",
                        "order.hold.buyback.released",
                        Some(Json::obj([
                            ("orderId", Json::str(&oid)),
                            ("house", Json::str("buyback")),
                        ])),
                        vec![
                            leg(
                                hold("house", "rewards-engine", "USDT", &format!("order:{oid}")),
                                "credit",
                                "10",
                            ),
                            leg(av("house", "rewards-engine", "USDT"), "debit", "10"),
                        ],
                    ),
                ),
                (
                    "buybackTakerFill",
                    post(
                        &format!("trade.fill.buyback:{oid}-fill"),
                        "trade",
                        "trade.fill.buyback",
                        Some(Json::obj([
                            ("fillId", Json::str(format!("{oid}-fill"))),
                            ("takerSide", Json::str("buy")),
                            ("makerFeeBps", Json::int(0)),
                            ("takerFeeBps", Json::int(0)),
                            ("makerOrderId", Json::str(&ask_id)),
                            ("takerOrderId", Json::str(&oid)),
                            ("house", Json::str("buyback")),
                        ])),
                        vec![
                            leg(
                                hold("house", "rewards-engine", "USDT", &format!("order:{oid}")),
                                "credit",
                                "10",
                            ),
                            leg(av("user", UA, "USDT"), "debit", "10"),
                            leg(
                                hold("user", UA, "BTC", &format!("order:{ask_id}")),
                                "credit",
                                "1",
                            ),
                            leg(av("house", "rewards-engine", "BTC"), "debit", "1"),
                        ],
                    ),
                ),
            ]),
        ),
        (
            "book",
            Json::obj([
                (
                    "funded",
                    Json::Array(vec![
                        deposit("test", &format!("{oid}-fee"), "user", UB, "USDT", "10"),
                        post(
                            &format!("fee:trade:{oid}-fee"),
                            "trade",
                            "fee.charged",
                            Some(Json::obj([("mode", Json::str("asset"))])),
                            vec![
                                leg(av("user", UB, "USDT"), "credit", "10"),
                                leg(av("house", "fees:trade", "USDT"), "debit", "10"),
                            ],
                        ),
                        post(
                            &format!("token.fee.sweep:buyback:{oid}:trade:USDT"),
                            "token",
                            "token.fee.swept",
                            Some(Json::obj([
                                ("windowId", Json::str(format!("buyback:{oid}"))),
                                ("sourceModule", Json::str("trade")),
                            ])),
                            vec![
                                leg(av("house", "fees:trade", "USDT"), "credit", "10"),
                                leg(av("house", "rewards-engine", "USDT"), "debit", "10"),
                            ],
                        ),
                    ]),
                ),
                ("held", bb_hold),
                (
                    "ask",
                    Json::Array(vec![
                        deposit("test", &format!("{ask_id}-btc"), "user", UA, "BTC", "1"),
                        order_hold(UA, "BTC", &ask_id, "1"),
                    ]),
                ),
            ]),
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
        ("makerRebate", maker_rebate()),
        ("withdrawFee", withdraw_fee()),
        ("withdrawReturn", withdraw_return()),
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
            "buyback",
            Json::obj([
                ("grant", buyback_set("grant")),
                ("bind", buyback_set("bind")),
            ]),
        ),
        (
            "staffHold",
            Json::obj([
                (
                    "funded",
                    deposit("bank-sandbox", "ops-funds", "user", UA, "USD", "40"),
                ),
                (
                    "place",
                    post(
                        "ops:hold:7",
                        "ops",
                        "ops.hold.placed",
                        Some(Json::obj([("holdNo", Json::str("7"))])),
                        vec![
                            leg(av("user", UA, "USD"), "credit", "40"),
                            leg(acct("user", UA, "USD", "hold", "ops:hold:7"), "debit", "40"),
                        ],
                    ),
                ),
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
                    deposit("test", "bind-funds", "user", UA, "USDT", "100"),
                ),
                (
                    "fundedFees",
                    deposit("test", "bind-fees", "house", "fees:builder", "USDT", "100"),
                ),
                ("orderHold", order_hold(UA, "USDT", "order-bind", "10")),
                (
                    "interestOnlyRepay",
                    post(
                        "bank.loan.repay:ln-bind:1",
                        "bank",
                        "loan.repaid",
                        Some(Json::obj([
                            ("loanId", Json::str("ln-bind")),
                            ("sequence", Json::int(1)),
                            ("principal", Json::str("0")),
                            ("interest", Json::str("1000000000000000000")),
                        ])),
                        vec![
                            leg(av("user", UA, "USDT"), "credit", "1"),
                            leg(av("house", "fees:bank", "USDT"), "debit", "1"),
                        ],
                    ),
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
