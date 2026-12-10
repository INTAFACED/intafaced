//! The funds a run is checked against before the engine is called (\`services/svc-agents/src/funds.ts\`, OWNER 107,
//! J-agents-02 #4), and how \`index.ts\` reads them (\`teamFunds\` over \`paymentMethodFunds\`).
//!
//! A ledger reading is the person's available balance in the fee asset; a wallet reading is the chosen wallet's balance
//! as the chain reports it, with the platform balance the run is billed to. A reading that cannot be made is unread, and
//! the run refuses \`agents.funds_unread\`: an unknown balance is not a covered one.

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

/// \`FundsReading\`.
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
        /// The platform balance the run is billed to; none on a reading made before it was added.
        billed: Option<Amount>,
    },
    /// The figure the person's partner reported for their payment method, with the partner's name for it and the time
    /// it reported it when it gave them (J-agents-02 #4).
    Partner {
        available: Amount,
        label: Option<String>,
        as_of: Option<String>,
    },
}

/// \`FundsUnreadError\`'s method and reason, or neither for any other failed read.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Unread {
    /// The wallet's address when the method was a wallet.
    pub address: Option<String>,
    pub reason: Option<&'static str>,
}

/// A query on a connection the caller already holds: a client or an open transaction.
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

/// \`FundsPort\`.
pub trait Funds: Send + Sync {
    /// The reading for this run; `db` is the caller's own connection to the agents' database, for what the session and
    /// the agent say: a hold passes the transaction it already holds, so the read takes no second pooled connection
    /// (#10290).
    fn available(
        &self,
        db: &mut dyn Rows,
        user_id: &str,
        asset_id: &str,
        agent_id: &str,
        session_id: &str,
    ) -> Result<Reading, Unread>;
}

/// \`FundsOutcome\`: a reading, or why there is none.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Read(Reading),
    Unread(Unread),
}

/// \`fundsShortfall\`: none when the reading covers \`amount\` after \`owed\`; else the outcome the refusal names.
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

/// \`fundsRefusalParams\`: a ledger reading keeps \`{ worstCase, asset }\`; a wallet adds its method, figure, source and
/// time; a partner adds its method, its name, figure, source and time; an unread wallet adds its method and reason.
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

/// The person's available balance in one asset, as svc-ledger records it (\`ledger.balance(userAvailable(...))\`).
pub trait Balances: Send + Sync {
    fn available(&self, user_id: &str, asset_id: &str) -> Result<Amount, String>;
}

/// No ledger to read: every read fails, so a run that needs a balance is refused as unread.
pub struct NoBalances;

impl Balances for NoBalances {
    fn available(&self, _: &str, _: &str) -> Result<Amount, String> {
        Err("svc-ledger is not wired".to_owned())
    }
}

/// svc-ledger's \`/trpc/balance\` door, signed as svc-agents, retried as the ledger client retries.
pub struct BalancesHttp {
    pub base_url: String,
    pub signer: CallSigner,
    pub fetch: Arc<dyn Fetch>,
    pub timeout_ms: u64,
    pub retries: u32,
    pub sleep: fn(Duration),
}

/// svc-ledger's balance read.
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

/// How \`index.ts\` reads funds: a team session by its business's payment method (\`teamFunds\`); a person's own agent
/// with a wallet chosen as its payment method by that wallet (`paymentMethodFunds`: identity says it is still linked,
/// then the chain's figure, with the platform balance the run is billed to); everyone else by how they pay: nothing to
/// pay with reads 0, a partner's reported figure (an unreported one is unread, never 0), else the ledger balance.
pub struct PersonFunds {
    pub payment: Box<dyn UsagePayment>,
    pub balances: Box<dyn Balances>,
    /// Identity's list of the person's linked wallets; none reads `identity_unreachable`.
    pub wallets: Option<Arc<dyn LinkedWallets>>,
    /// The payment token's chain reader; none (a blank owner value) reads `payment_token_unset`.
    pub chain: Option<Arc<dyn ChainBalance>>,
    /// The deadline over identity's and the chain's reads of one wallet (`FUNDS_READ_DEADLINE_MS`).
    pub deadline_ms: u64,
}

/// `FUNDS_READ_DEADLINE_MS`: the reading runs under the person's spend lock, so a slow node must not hold it.
pub const FUNDS_READ_DEADLINE_MS: u64 = 5_000;

/// `UUID_RE`: an id Postgres reads as a uuid, case-insensitively.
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
    /// `paymentMethodFunds`' wallet reading: identity says the chosen wallet is still linked, then the chain's figure,
    /// both under one deadline (past it the wallet is `method_unread`: which read was slow is not known); then the
    /// platform balance the run is billed to, which a failed read leaves unread with no method named.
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
        // A thread of its own, so a node that never answers is let go at the deadline; its late answer is dropped.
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

    /// svc-bank's usage-payment door answering a read for a partner-held person: its name, figure and as-of time.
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

    /// J-agents-02 #4 (#14874): a run whose worst case the partner's reported figure does not cover is refused naming
    /// the payment method, its figure, its source and its as-of time, not the balance alone.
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
