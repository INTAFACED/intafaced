use std::sync::Arc;
use std::sync::mpsc;
use std::time::Duration;

use postgres::types::ToSql;
use postgres::{GenericClient, Row};
use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s::CallSigner;

use crate::metering::ports::{HeldBy, PartnerFigure, UsagePayment};
use crate::navigator::onchain::ports::{Linked, LinkedWallets};
use crate::runtime::chain_balance::ChainBalance;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reading {
    Ledger(Amount),
    Wallet {
        available: Amount,
        token: String,
        address: String,
        chain_id: i64,
        block: String,
        as_of: String,
        billed: Option<Amount>,
    },
    Partner {
        available: Amount,
        label: Option<String>,
        as_of: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Unread {
    pub address: Option<String>,
    pub reason: Option<&'static str>,
}

pub trait Rows {
    fn rows(
        &mut self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Vec<Row>, postgres::Error>;
}

impl<C: GenericClient> Rows for C {
    fn rows(
        &mut self,
        sql: &str,
        params: &[&(dyn ToSql + Sync)],
    ) -> Result<Vec<Row>, postgres::Error> {
        self.query(sql, params)
    }
}

pub trait Funds: Send + Sync {
    fn available(
        &self,
        db: &mut dyn Rows,
        user_id: &str,
        asset_id: &str,
        agent_id: &str,
        session_id: &str,
    ) -> Result<Reading, Unread>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Read(Reading),
    Unread(Unread),
}

pub fn shortfall(reading: &Reading, owed: Amount, amount: Amount) -> Option<Outcome> {
    match reading {
        Reading::Ledger(available) | Reading::Partner { available, .. } => {
            (*available - owed < amount).then(|| Outcome::Read(reading.clone()))
        }
        Reading::Wallet {
            available, billed, ..
        } => {
            if *available < amount {
                return Some(Outcome::Read(reading.clone()));
            }
            let Some(billed) = billed else {
                return Some(Outcome::Unread(Unread::default()));
            };
            (*billed - owed < amount).then_some(Outcome::Read(Reading::Ledger(*billed)))
        }
    }
}

pub fn refusal_params(worst_case: &str, asset: &str, outcome: &Outcome) -> Vec<(String, Json)> {
    let s = |k: &str, v: &str| (k.to_owned(), Json::str(v));
    let mut base = vec![s("worstCase", worst_case), s("asset", asset)];
    match outcome {
        Outcome::Read(Reading::Ledger(_)) => {}
        Outcome::Read(Reading::Partner {
            available,
            label,
            as_of,
        }) => {
            base.extend([
                s("method", "partner"),
                s("available", &format_amount(*available)),
                s("source", "partner"),
            ]);
            if let Some(l) = label {
                base.push(s("label", l));
            }
            if let Some(t) = as_of {
                base.push(s("asOf", t));
            }
        }
        Outcome::Read(Reading::Wallet {
            available,
            token,
            address,
            chain_id,
            block,
            as_of,
            ..
        }) => {
            base.extend([
                s("method", "wallet"),
                s("address", address),
                s("available", &format_amount(*available)),
                s("token", token),
                s("source", "chain"),
                ("chainId".to_owned(), Json::int(*chain_id)),
                s("block", block),
                s("asOf", as_of),
            ]);
        }
        Outcome::Unread(Unread {
            address: None,
            reason,
        }) => {
            if let Some(r) = reason {
                base.push(s("reason", r));
            }
        }
        Outcome::Unread(Unread {
            address: Some(a),
            reason,
        }) => {
            base.extend([
                s("method", "wallet"),
                s("address", a),
                s("reason", reason.unwrap_or("method_unread")),
            ]);
        }
    }
    base
}

pub trait Balances: Send + Sync {
    fn available(&self, user_id: &str, asset_id: &str) -> Result<Amount, String>;
}

pub struct NoBalances;

impl Balances for NoBalances {
    fn available(&self, _: &str, _: &str) -> Result<Amount, String> {
        Err("svc-ledger is not wired".to_owned())
    }
}

pub struct BalancesHttp {
    pub base_url: String,
    pub signer: CallSigner,
    pub fetch: Arc<dyn Fetch>,
    pub timeout_ms: u64,
    pub retries: u32,
    pub sleep: fn(Duration),
}

pub const BALANCE_PATH: &str = "/trpc/balance";

impl BalancesHttp {
    pub fn new(base_url: &str, signer: CallSigner, fetch: Arc<dyn Fetch>) -> BalancesHttp {
        BalancesHttp {
            base_url: base_url.trim_end_matches('/').to_owned(),
            signer,
            fetch,
            timeout_ms: 10_000,
            retries: 2,
            sleep: std::thread::sleep,
        }
    }
}

impl Balances for BalancesHttp {
    fn available(&self, user_id: &str, asset_id: &str) -> Result<Amount, String> {
        let payload = Json::obj([
            ("ownerType", Json::str("user")),
            ("ownerId", Json::str(user_id)),
            ("assetId", Json::str(asset_id)),
            ("kind", Json::str("available")),
        ])
        .compact();
        let url = format!("{}{BALANCE_PATH}", self.base_url);
        let mut attempt = 0;
        loop {
            let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
            headers.extend(
                self.signer
                    .sign(&payload, "POST", BALANCE_PATH, "application/json")?,
            );
            let sent = self.fetch.fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: url.clone(),
                headers,
                body: Some(payload.clone()),
                timeout_ms: Some(self.timeout_ms),
                refuse_redirect: false,
            });
            let retryable = match &sent {
                Err(_) => true,
                Ok(res) => [502, 503, 504].contains(&res.status),
            };
            if retryable && attempt < self.retries {
                (self.sleep)(Duration::from_millis(150 << attempt));
                attempt += 1;
                continue;
            }
            let res = sent.map_err(|e| e.message)?;
            if !res.ok() {
                return Err(format!("svc-ledger balance failed ({})", res.status));
            }
            let body = json::parse(&res.body).map_err(|e| e.message)?;
            return match (body.get("accountId"), body.get("amount")) {
                (Some(Json::String(_)), Some(Json::String(a))) => parse_amount(a),
                _ => Err("svc-ledger balance answered another shape".to_owned()),
            };
        }
    }
}

pub struct PersonFunds {
    pub payment: Box<dyn UsagePayment>,
    pub balances: Box<dyn Balances>,
    pub wallets: Option<Arc<dyn LinkedWallets>>,
    pub chain: Option<Arc<dyn ChainBalance>>,
    pub deadline_ms: u64,
}

pub const FUNDS_READ_DEADLINE_MS: u64 = 5_000;

pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

fn unread() -> Unread {
    Unread::default()
}

impl PersonFunds {
    fn wallet(&self, user_id: &str, asset_id: &str, address: String) -> Result<Reading, Unread> {
        let unread = |reason: &'static str| Unread {
            address: Some(address.clone()),
            reason: Some(reason),
        };
        let Some(chain) = self.chain.clone() else {
            return Err(unread("payment_token_unset"));
        };
        let wallets = self.wallets.clone();
        let (user, chosen) = (user_id.to_owned(), address.clone());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let read = match wallets.as_ref().and_then(|w| w.read(&user)) {
                None => Err("identity_unreachable"),
                Some(Linked::AccountInactive) => Err("account_inactive"),
                Some(Linked::Usable(linked)) if !linked.iter().any(|w| w.address == chosen) => {
                    Err("wallet_unlinked")
                }
                Some(Linked::Usable(_)) => chain.read(&chosen),
            };
            let _ = tx.send(read);
        });
        let read = rx
            .recv_timeout(Duration::from_millis(self.deadline_ms))
            .unwrap_or(Err("method_unread"))
            .map_err(unread)?;
        let (Reading::Ledger(billed)
        | Reading::Partner {
            available: billed, ..
        }) = self.by_payment(user_id, asset_id, None)?
        else {
            return Err(Unread::default());
        };
        Ok(Reading::Wallet {
            available: read.available,
            token: read.token,
            address,
            chain_id: read.chain_id,
            block: read.block,
            as_of: read.as_of,
            billed: Some(billed),
        })
    }

    fn by_payment(
        &self,
        user_id: &str,
        asset_id: &str,
        business: Option<&str>,
    ) -> Result<Reading, Unread> {
        match self.payment.read_figure(user_id, asset_id, business) {
            Err(_) => Err(unread()),
            Ok((HeldBy::None, _)) => Ok(Reading::Ledger(Amount::ZERO)),
            Ok((HeldBy::Partner, None)) => Err(unread()),
            Ok((
                HeldBy::Partner,
                Some(PartnerFigure {
                    available,
                    label,
                    as_of,
                }),
            )) => parse_amount(&available)
                .map(|available| Reading::Partner {
                    available,
                    label,
                    as_of,
                })
                .map_err(|_| unread()),
            Ok((HeldBy::Ledger, _)) => self
                .balances
                .available(user_id, asset_id)
                .map(Reading::Ledger)
                .map_err(|_| unread()),
        }
    }
}

impl Funds for PersonFunds {
    fn available(
        &self,
        db: &mut dyn Rows,
        user_id: &str,
        asset_id: &str,
        agent_id: &str,
        session_id: &str,
    ) -> Result<Reading, Unread> {
        let team: Option<String> = db
            .rows(
                "SELECT business_id::text FROM agents.team_sessions WHERE session_id = $1::text::uuid",
                &[&session_id],
            )
            .and_then(|rows| rows.first().map(|r| r.try_get::<_, String>(0)).transpose())
            .map_err(|_| unread())?;
        if let Some(business) = team {
            return self.by_payment(user_id, asset_id, Some(&business));
        }
        if let Some(own) = agent_id.strip_prefix("own.") {
            let method: Option<String> = if is_uuid(own) {
                db.rows(
                    "SELECT address FROM agents.own_agent_payment_methods
                      WHERE owner_id = $1::text AND agent_id = $2::text::uuid",
                    &[&user_id, &own],
                )
                .and_then(|rows| rows.first().map(|r| r.try_get::<_, String>(0)).transpose())
                .map_err(|_| Unread {
                    address: None,
                    reason: Some("method_unread"),
                })?
            } else {
                None
            };
            if let Some(address) = method {
                return self.wallet(user_id, asset_id, address);
            }
        }
        self.by_payment(user_id, asset_id, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metering::ports::UsagePaymentHttp;
    use service_kit::http::{FetchError, HttpResponse};

    struct PartnerBank;
    impl Fetch for PartnerBank {
        fn fetch(&self, _: &HttpRequest) -> Result<HttpResponse, FetchError> {
            Ok(HttpResponse {
                status: 200,
                body: r#"{"heldBy":"partner","label":"TEST partner bank","available":"0.005","asOf":"2026-12-10T09:00:00.000Z"}"#
                    .to_owned(),
            })
        }
    }

    // Catches: svc-bank's partner label and as-of time dropped between the read and the refusal; both are optional strings, so the types let them fall away.
    #[test]
    fn a_partner_shortfall_names_the_method_its_figure_source_and_time() {
        let funds = PersonFunds {
            payment: Box::new(UsagePaymentHttp::new(
                "http://bank.test",
                CallSigner::new(
                    "svc-agents",
                    "svc-bank",
                    "TEST-shared-secret-0123456789abcdef",
                    None,
                ),
                Arc::new(PartnerBank),
            )),
            balances: Box::new(NoBalances),
            wallets: None,
            chain: None,
            deadline_ms: FUNDS_READ_DEADLINE_MS,
        };
        let reading = funds
            .by_payment("u-test", "USDT", None)
            .expect("the partner's figure is read");
        let worst = parse_amount("0.012").unwrap();
        let short = shortfall(&reading, Amount::ZERO, worst).expect("0.005 does not cover 0.012");
        let params = refusal_params("0.012", "USDT", &short);
        let get = |k: &str| {
            params
                .iter()
                .find(|(key, _)| key == k)
                .map(|(_, v)| v.clone())
        };
        assert_eq!(get("method"), Some(Json::str("partner")));
        assert_eq!(get("label"), Some(Json::str("TEST partner bank")));
        assert_eq!(get("available"), Some(Json::str("0.005")));
        assert_eq!(get("source"), Some(Json::str("partner")));
        assert_eq!(get("asOf"), Some(Json::str("2026-12-10T09:00:00.000Z")));
        assert_eq!(get("worstCase"), Some(Json::str("0.012")));
    }
}
