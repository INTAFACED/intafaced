use service_kit::json::Json;
use service_kit::zod::{self, Ctx, Issue};

fn at(path: &[String], key: &str) -> Vec<String> {
    let mut p = path.to_vec();
    p.push(key.to_owned());
    p
}

fn field<'a>(fields: &'a [(String, Json)], key: &str) -> Option<&'a Json> {
    fields.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn string(c: &mut Ctx, fields: &[(String, Json)], key: &str, path: &[String]) -> Option<String> {
    c.string(field(fields, key), &at(path, key))
        .map(str::to_owned)
}

fn optional_string(
    c: &mut Ctx,
    fields: &[(String, Json)],
    key: &str,
    path: &[String],
) -> Option<Option<String>> {
    match field(fields, key) {
        None => Some(None),
        v => c.string(v, &at(path, key)).map(|s| Some(s.to_owned())),
    }
}

fn bounded(
    c: &mut Ctx,
    fields: &[(String, Json)],
    key: &str,
    min: i64,
    max: i64,
    path: &[String],
) -> Option<String> {
    let p = at(path, key);
    let s = c.string(field(fields, key), &p)?;
    c.length(s, Some(min), Some(max), &p);
    Some(s.to_owned())
}

fn root<'a>(c: &mut Ctx, input: Option<&'a Json>) -> Option<&'a [(String, Json)]> {
    c.object(input, &[])
}

fn done<T>(c: Ctx, value: Option<T>) -> Result<T, Vec<Issue>> {
    match value {
        Some(v) if c.issues.is_empty() => Ok(v),
        _ => Err(c.issues),
    }
}

const SIDES: [&str; 2] = ["buy", "sell"];
const DECIMAL_18: &str = r"/^\d+(\.\d{1,18})?$/";
const ADDRESS: &str = "/^0x[0-9a-fA-F]{40}$/";
const HEX: &str = "/^0x[0-9a-fA-F]+$/";

pub fn is_decimal_18(s: &str) -> bool {
    let (whole, frac) = match s.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (s, None),
    };
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    digits(whole) && frac.is_none_or(|f| digits(f) && f.len() <= 18)
}

pub fn is_address(s: &str) -> bool {
    s.len() == 42 && s.starts_with("0x") && s.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
}

fn is_hex(s: &str) -> bool {
    s.len() > 2 && s.starts_with("0x") && s.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
}

pub struct Quote {
    pub symbol: String,
    pub side: String,
    pub qty: String,
}

pub fn quote(input: Option<&Json>) -> Result<Quote, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let symbol = bounded(&mut c, f, "symbol", 1, 64, &[]);
        let side = c
            .one_of(field(f, "side"), &SIDES, &at(&[], "side"))
            .map(str::to_owned);
        let p = at(&[], "qty");
        let qty = c.string(field(f, "qty"), &p).map(|s| {
            c.regex_message(
                is_decimal_18(s),
                DECIMAL_18,
                "amounts are decimal strings with at most 18 decimal places",
                &p,
            );
            s.to_owned()
        });
        (symbol, side, qty)
    });
    let value = v.and_then(|(symbol, side, qty)| {
        Some(Quote {
            symbol: symbol?,
            side: side?,
            qty: qty?,
        })
    });
    done(c, value)
}

pub struct PreviewQuote {
    pub venue: String,
    pub kind: String,
    pub fillable_qty: String,
    pub quote_amount: String,
    pub fee_bps: i64,
    pub settlement_cost: String,
}

pub struct Preview {
    pub side: String,
    pub qty: String,
    pub quotes: Vec<PreviewQuote>,
}

pub fn route_preview(input: Option<&Json>) -> Result<Preview, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let side = c
            .one_of(field(f, "side"), &SIDES, &at(&[], "side"))
            .map(str::to_owned);
        let qty = string(&mut c, f, "qty", &[]);
        let qp = at(&[], "quotes");
        let quotes = c.array(field(f, "quotes"), &qp).map(|items| {
            items
                .iter()
                .enumerate()
                .map(|(i, item)| {
                    let p = zod::index(&qp, i);
                    let q = c.object(Some(item), &p)?;
                    let venue = bounded_min(&mut c, q, "venue", &p);
                    let kind = c
                        .one_of(field(q, "kind"), &["book", "pool"], &at(&p, "kind"))
                        .map(str::to_owned);
                    let fillable_qty = string(&mut c, q, "fillableQty", &p);
                    let quote_amount = string(&mut c, q, "quoteAmount", &p);
                    let fee_bps = c.int_between(field(q, "feeBps"), 0, 9_999, &at(&p, "feeBps"));
                    let settlement_cost = string(&mut c, q, "settlementCost", &p);
                    Some(PreviewQuote {
                        venue: venue?,
                        kind: kind?,
                        fillable_qty: fillable_qty?,
                        quote_amount: quote_amount?,
                        fee_bps: fee_bps?,
                        settlement_cost: settlement_cost?,
                    })
                })
                .collect::<Vec<_>>()
        });
        (side, qty, quotes)
    });
    let value = v.and_then(|(side, qty, quotes)| {
        Some(Preview {
            side: side?,
            qty: qty?,
            quotes: quotes?.into_iter().collect::<Option<Vec<_>>>()?,
        })
    });
    done(c, value)
}

fn bounded_min(
    c: &mut Ctx,
    fields: &[(String, Json)],
    key: &str,
    path: &[String],
) -> Option<String> {
    let p = at(path, key);
    let s = c.string(field(fields, key), &p)?;
    c.length(s, Some(1), None, &p);
    Some(s.to_owned())
}

pub enum Window {
    Text(String),
    Bounds {
        starts_at: Option<String>,
        ends_at: Option<String>,
    },
}

pub struct LimitOrder {
    pub symbol: String,
    pub side: String,
    pub price: Option<String>,
    pub size: Option<String>,
    pub window: Option<Window>,
}

fn window(c: &mut Ctx, v: Option<&Json>, path: &[String]) -> Option<Option<Window>> {
    match v {
        None => Some(None),
        Some(Json::String(s)) => Some(Some(Window::Text(s.clone()))),
        Some(Json::Object(f)) => {
            let mut inner = Ctx::new();
            let starts_at = optional_string(&mut inner, f, "startsAt", &[]);
            let ends_at = optional_string(&mut inner, f, "endsAt", &[]);
            if inner.issues.is_empty() {
                return Some(Some(Window::Bounds {
                    starts_at: starts_at?,
                    ends_at: ends_at?,
                }));
            }
            let mut text = Ctx::new();
            text.string(v, &[]);
            c.union_failed(vec![text.issues, inner.issues], path);
            None
        }
        other => {
            let mut text = Ctx::new();
            text.string(other, &[]);
            let mut object = Ctx::new();
            object.object(other, &[]);
            c.union_failed(vec![text.issues, object.issues], path);
            None
        }
    }
}

pub fn limit_order(input: Option<&Json>) -> Result<LimitOrder, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let symbol = string(&mut c, f, "symbol", &[]);
        let side = c
            .one_of(field(f, "side"), &SIDES, &at(&[], "side"))
            .map(str::to_owned);
        let price = optional_string(&mut c, f, "price", &[]);
        let size = optional_string(&mut c, f, "size", &[]);
        let window = window(&mut c, field(f, "window"), &at(&[], "window"));
        (symbol, side, price, size, window)
    });
    let value = v.and_then(|(symbol, side, price, size, window)| {
        Some(LimitOrder {
            symbol: symbol?,
            side: side?,
            price: price?,
            size: size?,
            window: window?,
        })
    });
    done(c, value)
}

#[derive(Debug, Clone)]
pub struct TypedOrder {
    pub variant: String,
    pub maker: String,
    pub token_in: String,
    pub token_out: String,
    pub amount_in: String,
    pub trigger_price: String,
    pub min_out: String,
    pub expiry: Option<String>,
    pub slippage_bps: Option<String>,
}

#[derive(Debug, Clone)]
pub struct TriggerOrder {
    pub typed_order: TypedOrder,
    pub signature: Option<String>,
}

pub fn trigger_order(input: Option<&Json>) -> Result<TriggerOrder, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let tp = at(&[], "typedOrder");
        let typed = c.object(field(f, "typedOrder"), &tp).map(|t| {
            let variant = string(&mut c, t, "variant", &tp);
            let maker = string(&mut c, t, "maker", &tp);
            let token_in = string(&mut c, t, "tokenIn", &tp);
            let token_out = string(&mut c, t, "tokenOut", &tp);
            let amount_in = string(&mut c, t, "amountIn", &tp);
            let trigger_price = string(&mut c, t, "triggerPrice", &tp);
            let min_out = string(&mut c, t, "minOut", &tp);
            let expiry = optional_string(&mut c, t, "expiry", &tp);
            let slippage_bps = optional_string(&mut c, t, "slippageBps", &tp);
            Some(TypedOrder {
                variant: variant?,
                maker: maker?,
                token_in: token_in?,
                token_out: token_out?,
                amount_in: amount_in?,
                trigger_price: trigger_price?,
                min_out: min_out?,
                expiry: expiry?,
                slippage_bps: slippage_bps?,
            })
        });
        let signature = optional_string(&mut c, f, "signature", &[]);
        (typed, signature)
    });
    let value = v.and_then(|(typed, signature)| {
        Some(TriggerOrder {
            typed_order: typed??,
            signature: signature?,
        })
    });
    done(c, value)
}

pub fn order_hash(input: Option<&Json>) -> Result<String, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).and_then(|f| string(&mut c, f, "orderHash", &[]));
    done(c, v)
}

fn address(c: &mut Ctx, fields: &[(String, Json)], key: &str) -> Option<String> {
    let p = at(&[], key);
    let s = c.string(field(fields, key), &p)?;
    c.regex(is_address(s), ADDRESS, &p);
    Some(s.to_owned())
}

pub fn auth_challenge(input: Option<&Json>) -> Result<(String, i64), Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let a = address(&mut c, f, "address");
        let chain = c.int_positive(field(f, "chainId"), &at(&[], "chainId"));
        (a, chain)
    });
    done(c, v.and_then(|(a, chain)| Some((a?, chain?))))
}

pub fn auth_verify(input: Option<&Json>) -> Result<(String, String), Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).map(|f| {
        let challenge = bounded(&mut c, f, "challenge", 1, 4096, &[]);
        let p = at(&[], "signature");
        let signature = c.string(field(f, "signature"), &p).map(|s| {
            c.regex(is_hex(s), HEX, &p);
            s.to_owned()
        });
        (challenge, signature)
    });
    done(c, v.and_then(|(a, b)| Some((a?, b?))))
}

pub fn token(input: Option<&Json>, key: &str) -> Result<String, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).and_then(|f| bounded(&mut c, f, key, 1, 4096, &[]));
    done(c, v)
}

pub fn wallet(input: Option<&Json>) -> Result<String, Vec<Issue>> {
    let mut c = Ctx::new();
    let v = root(&mut c, input).and_then(|f| address(&mut c, f, "wallet"));
    done(c, v)
}
