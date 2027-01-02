use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;
use sha2::{Digest, Sha256};

use super::{AccountRef, Move, TestPartner};

pub const CONFIRMATIONS: u64 = 12;
pub const ASSET: &str = "USDC";
const TRANSFER_TOPIC: &str = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const MAX_CREDITS: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    pub key: String,
    pub user_id: String,
    pub tx_hash: String,
    pub log_index: u64,
    pub amount: Amount,
    pub from: String,
    pub block: u64,
    pub seen_at: Instant,
    pub available_at: Option<Instant>,
    pub move_id: Option<String>,
    /// Paid in on a TEST chain that is gone: it was credited, and today's chain doesn't know it.
    gone: bool,
}

#[derive(Debug, Default)]
struct Watch {
    owners: HashMap<String, String>,
    resumed: HashMap<String, u64>,
    kept: Vec<Kept>,
    at: HashMap<String, usize>,
    /// The first block a bank looked at on this chain, this one or an earlier start of it: `Since` keeps it.
    first: Option<u64>,
    from: Option<u64>,
    head: u64,
    rpc_id: u64,
    last_poll_ok_at: Option<Instant>,
    last_poll_error: Option<String>,
}

pub struct ReconSnapshot {
    pub last_poll_ok_at: Option<Instant>,
    pub last_poll_error: Option<String>,
    pub app_confirmed_in_period: Vec<Kept>,
    pub partner_in_period: Vec<Move>,
    pub partner_by_key: HashMap<String, Move>,
    pub app_by_key: HashMap<String, Kept>,
    pub partner_down: bool,
}

/// What one person paid in, as far as block `head`: `seen` in all, and `waiting` of it not credited yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arriving {
    pub head: u64,
    pub since: u64,
    pub seen: Amount,
    pub waiting: Amount,
}

/// Keeps the block from which a bank has looked at a chain, over every start.
pub trait Since: Send + Sync {
    /// The block kept for this chain, by the hash of its first block. For the first chain ever that is `now`. One that came after another is
    /// read from its beginning, because nobody has looked at it yet.
    fn first(&self, chain_id: u64, genesis: &str, now: u64) -> Result<u64, String>;
}

pub struct PayInRail {
    pub rpc_url: String,
    pub chain_id: u64,
    pub token: String,
    pub decimals: u32,
    fetch: Box<dyn Fetch>,
    /// None: only this start counts, as in a test of one start.
    since: Option<Box<dyn Since>>,
    watch: Mutex<Watch>,
}

pub fn address(user_id: &str) -> String {
    let hex: String = Sha256::digest(format!("INTAFACED TEST partner pay-in:{user_id}").as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("0x{}", hex.get(24..).unwrap_or_default())
}

pub fn units_to_amount(units: u128, decimals: u32) -> Result<Amount, String> {
    let scale = 10u128.checked_pow(decimals).ok_or("too many decimals")?;
    let whole = units / scale;
    let width = usize::try_from(decimals).map_err(|e| e.to_string())?;
    let frac = format!("{:0width$}", units % scale);
    let frac = frac.trim_end_matches('0');
    parse_amount(&if frac.is_empty() {
        whole.to_string()
    } else {
        format!("{whole}.{frac}")
    })
}

fn big(text: &str) -> Result<u128, String> {
    match text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        Some("") => Ok(0),
        Some(hex) => u128::from_str_radix(hex, 16).map_err(|e| e.to_string()),
        None => text.parse::<u128>().map_err(|e| e.to_string()),
    }
}

fn str_of<'a>(v: &'a Json, key: &str) -> Result<&'a str, String> {
    match v.get(key) {
        Some(Json::String(s)) => Ok(s),
        _ => Err(format!("TEST chain log has no {key}")),
    }
}

pub fn for_stack(
    partner: bool,
    rpc_url: Option<&str>,
    chain_id: Option<&str>,
    token: Option<&str>,
    fetch: Box<dyn Fetch>,
) -> Result<Option<PayInRail>, String> {
    let trim = |v: Option<&str>| v.map(service_kit::money::js_trim).unwrap_or("").to_owned();
    let (rpc_url, chain_id, token) = (trim(rpc_url), trim(chain_id), trim(token));
    if !partner || rpc_url.is_empty() || chain_id.is_empty() || token.is_empty() {
        return Ok(None);
    }
    let digits = chain_id.bytes().all(|b| b.is_ascii_digit());
    if !digits || chain_id.len() > 10 || chain_id.starts_with('0') {
        return Err("BANK_TEST_PAY_IN_CHAIN_ID must be a chain id".to_owned());
    }
    let chain_id = chain_id.parse::<u64>().map_err(|e| e.to_string())?;
    let url = url::Url::parse(&rpc_url).map_err(|e| e.to_string())?;
    let host = url.host_str().unwrap_or_default();
    if !["127.0.0.1", "localhost", "[::1]", "::1"].contains(&host) {
        return Err(format!(
            "the TEST partner's pay-in watches a loopback TEST chain only, not {rpc_url}"
        ));
    }
    let token = token.to_lowercase();
    let address_ok = token.len() == 42
        && token.starts_with("0x")
        && token
            .bytes()
            .skip(2)
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !address_ok {
        return Err("the TEST pay-in token must be an address".to_owned());
    }
    Ok(Some(PayInRail {
        rpc_url,
        chain_id,
        token,
        decimals: 6,
        fetch,
        since: None,
        watch: Mutex::new(Watch::default()),
    }))
}

impl PayInRail {
    #[must_use]
    pub fn keeping(mut self, since: Box<dyn Since>) -> Self {
        self.since = Some(since);
        self
    }

    /// The block from which everybody is looked for. It is settled before anybody is, so a start never skips what came just before it.
    fn first(&self, head: u64) -> Result<u64, String> {
        if let Some(first) = self.watch().first {
            return Ok(first);
        }
        let now = head.saturating_add(1);
        let first = match &self.since {
            None => now,
            Some(kept) => {
                let block = self.rpc(
                    "eth_getBlockByNumber",
                    Json::Array(vec![Json::str("0x0"), Json::Bool(false)]),
                )?;
                kept.first(self.chain_id, str_of(&block, "hash")?, now)?
            }
        };
        let mut w = self.watch();
        // Somebody can have been asked for already, from a later block on.
        w.from = w.from.map(|from| from.min(first));
        Ok(*w.first.get_or_insert(first))
    }

    fn watch(&self) -> std::sync::MutexGuard<'_, Watch> {
        self.watch
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn rpc(&self, method: &str, params: Json) -> Result<Json, String> {
        let id = {
            let mut w = self.watch();
            w.rpc_id = w.rpc_id.saturating_add(1);
            w.rpc_id
        };
        let body = Json::obj([
            ("jsonrpc", Json::str("2.0")),
            ("id", Json::int(i64::try_from(id).unwrap_or(i64::MAX))),
            ("method", Json::str(method)),
            ("params", params),
        ]);
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: self.rpc_url.clone(),
                headers: vec![("content-type".to_owned(), "application/json".to_owned())],
                body: Some(body.compact()),
                timeout_ms: Some(5_000),
                refuse_redirect: false,
            })
            .map_err(|e| e.message)?;
        let answer = json::parse(&res.body).map_err(|e| e.message)?;
        let error = answer.get("error").filter(|e| !matches!(e, Json::Null));
        if !res.ok() || error.is_some() {
            let why = match error.and_then(|e| e.get("message")) {
                Some(Json::String(m)) => m.clone(),
                _ => res.status.to_string(),
            };
            return Err(format!("TEST chain {method} failed: {why}"));
        }
        Ok(answer.get("result").cloned().unwrap_or(Json::Null))
    }

    pub fn route(&self, user_id: &str) -> String {
        let a = address(user_id);
        let mut w = self.watch();
        // money can arrive before this bank has heard of the person, so it looks once more from its first block on
        if w.owners.insert(a.clone(), user_id.to_owned()).is_none() {
            w.from = w.first.into_iter().chain(w.from).min();
        }
        a
    }

    /// A filled account resumes at the oldest unconfirmed deposit or the next unread block.
    /// The other addresses in the same poll must still start at their own first block.
    pub(crate) fn resume(&self, user: &str, since: u64) {
        let address = self.route(user);
        let mut w = self.watch();
        let start = since.min(w.first.unwrap_or(since));
        if let std::collections::hash_map::Entry::Vacant(slot) = w.resumed.entry(address) {
            slot.insert(start);
            w.from = Some(start.min(w.from.unwrap_or(start)));
        }
    }

    /// Asks for the person's address too, so nothing they paid in is missed from here on. `None`: it hasn't looked at every block for them
    /// yet, so what they paid in isn't known.
    pub fn arriving(
        &self,
        user_id: &str,
        free: impl FnOnce() -> Amount,
    ) -> Option<(Arriving, Amount)> {
        self.route(user_id);
        let w = self.watch();
        if w.from != Some(w.head.saturating_add(1)) {
            return None;
        }
        // a payment becomes free money only under this lock, so it is never in both figures or in neither
        let free = free();
        let sum = |waiting: bool| {
            w.kept
                .iter()
                .filter(|k| {
                    k.user_id == user_id && !k.gone && !(waiting && k.available_at.is_some())
                })
                .try_fold(Amount::ZERO, |all, k| all.checked_add(k.amount))
        };
        Some((
            Arriving {
                head: w.head,
                since: w
                    .kept
                    .iter()
                    .filter(|k| k.user_id == user_id && k.available_at.is_none())
                    .map(|k| k.block)
                    .min()
                    .unwrap_or_else(|| w.head.saturating_add(1)),
                seen: sum(false)?,
                waiting: sum(true)?,
            },
            free,
        ))
    }

    pub fn credits(&self, user_id: &str) -> (Vec<Kept>, u64) {
        let w = self.watch();
        (
            w.kept
                .iter()
                .rev()
                .filter(|k| k.user_id == user_id)
                .cloned()
                .collect(),
            w.head,
        )
    }

    pub fn recon_snapshot(
        &self,
        partner: &TestPartner,
        key_prefix: &str,
        from: Instant,
        to: Instant,
    ) -> ReconSnapshot {
        let w = self.watch();
        let state = partner.lock();
        let is_confirmed = |k: &Kept| {
            k.available_at.is_some()
                || (w.head >= k.block
                    && w.head.saturating_sub(k.block).saturating_add(1) >= CONFIRMATIONS)
        };
        let app_confirmed_in_period: Vec<Kept> = w
            .kept
            .iter()
            .filter(|k| is_confirmed(k) && k.seen_at >= from && k.seen_at < to)
            .cloned()
            .collect();
        let partner_in_period = state.book.moves_with_prefix_in_period(key_prefix, from, to);

        let partner_down = w.owners.values().any(|u| state.down(u))
            || app_confirmed_in_period
                .iter()
                .any(|k| state.down(&k.user_id))
            || partner_in_period.iter().any(|m| state.down(&m.to.user_id));

        let mut partner_by_key = HashMap::new();
        for k in &app_confirmed_in_period {
            if let Some(m) = state.book.by_key(&k.key) {
                partner_by_key.insert(k.key.clone(), m.clone());
            }
        }
        let mut app_by_key = HashMap::new();
        for m in &partner_in_period {
            if let Some(&idx) = w.at.get(&m.key)
                && let Some(k) = w.kept.get(idx)
                && is_confirmed(k)
            {
                app_by_key.insert(m.key.clone(), k.clone());
            }
        }

        ReconSnapshot {
            last_poll_ok_at: w.last_poll_ok_at,
            last_poll_error: w.last_poll_error.clone(),
            app_confirmed_in_period,
            partner_in_period,
            partner_by_key,
            app_by_key,
            partner_down,
        }
    }

    pub fn poll(&self, partner: &TestPartner, now: impl Fn() -> Instant) -> Result<(), String> {
        match self.poll_inner(partner, now) {
            Ok(()) => Ok(()),
            Err(e) => {
                self.watch().last_poll_error = Some(e.clone());
                Err(e)
            }
        }
    }

    /// What an earlier process took in counts as seen, and the look at the chain starts again for these people at their first one: a
    /// payment that arrived while no bank ran is found, also one that a later one overtook, and one that was credited keeps its name, so it
    /// is never credited again. A TEST chain that started anew doesn't know that first one, and is read from its own beginning.
    fn go_on(&self, partner: &TestPartner) -> Result<(), String> {
        let mut state = partner.lock();
        state
            .sure()
            .map_err(|_| "the TEST partner's book isn't read yet".to_owned())?;
        let arrived = std::mem::take(&mut state.arrived);
        drop(state);
        let taken = self.take_up(&arrived);
        if taken.is_err() {
            // The chain didn't say. The next look asks again.
            partner.lock().arrived.extend(arrived);
        }
        taken
    }

    /// Whether today's chain has this payment, in the same block.
    fn has_it(&self, k: &Kept) -> Result<bool, String> {
        let receipt = self.rpc(
            "eth_getTransactionReceipt",
            Json::Array(vec![Json::str(&k.tx_hash)]),
        )?;
        match receipt {
            Json::Null => Ok(false),
            found => Ok(big(str_of(&found, "blockNumber")?)? == u128::from(k.block)),
        }
    }

    fn take_up(&self, arrived: &[(Move, String, u64)]) -> Result<(), String> {
        let ours = format!("bank.pay-in:usdc:{}:", self.chain_id);
        let mut people: BTreeMap<String, Vec<Kept>> = BTreeMap::new();
        for (m, from, block) in arrived {
            let Some((tx_hash, log_index)) = m
                .key
                .strip_prefix(&ours)
                .and_then(|rest| rest.rsplit_once(':'))
                .and_then(|(tx, at)| Some((tx.to_owned(), at.parse().ok()?)))
            else {
                continue;
            };
            let k = Kept {
                key: m.key.clone(),
                user_id: m.to.user_id.clone(),
                tx_hash,
                log_index,
                amount: m.amount,
                from: from.clone(),
                block: *block,
                seen_at: m.moved_at,
                available_at: Some(m.moved_at),
                move_id: Some(m.id.clone()),
                gone: false,
            };
            people.entry(k.user_id.clone()).or_default().push(k);
        }
        // Every question comes before the first change, so a chain that falls silent halfway leaves nothing half done.
        // They stand in the order in which they were credited: where the oldest is there, all are. Where it isn't, the newest ones may be.
        for theirs in people.values_mut() {
            let Some(first) = theirs.first() else {
                continue;
            };
            if self.has_it(first)? {
                continue;
            }
            let mut newer = true;
            for k in theirs.iter_mut().rev() {
                newer = newer && self.has_it(k)?;
                k.gone = !newer;
            }
        }
        for (user, theirs) in people {
            let all_there = theirs.iter().all(|k| !k.gone);
            let first = theirs.iter().map(|k| k.block).min().filter(|_| all_there);
            self.resume(&user, first.unwrap_or(0));
            let mut w = self.watch();
            for k in theirs {
                if w.at.contains_key(&k.key) || w.kept.len() >= MAX_CREDITS {
                    continue;
                }
                let at = w.kept.len();
                w.at.insert(k.key.clone(), at);
                w.kept.push(k);
            }
        }
        Ok(())
    }

    fn poll_inner(&self, partner: &TestPartner, now: impl Fn() -> Instant) -> Result<(), String> {
        let head_json = self.rpc("eth_blockNumber", Json::Array(Vec::new()))?;
        let head_text = match &head_json {
            Json::String(s) => s.clone(),
            Json::Number(n) => json::js_number_string(*n),
            _ => return Err("TEST chain eth_blockNumber gave no number".to_owned()),
        };
        let head = u64::try_from(big(&head_text)?).map_err(|e| e.to_string())?;
        let first = self.first(head)?;
        self.go_on(partner)?;
        let (from, owners) = {
            let mut w = self.watch();
            w.head = head;
            let from = *w.from.get_or_insert(first);
            (from, w.owners.keys().cloned().collect::<Vec<_>>())
        };
        if !owners.is_empty() && head >= from {
            let padded = owners
                .iter()
                .map(|a| {
                    Json::str(format!(
                        "0x{}{}",
                        "0".repeat(24),
                        a.get(2..).unwrap_or_default()
                    ))
                })
                .collect();
            let logs = self.rpc(
                "eth_getLogs",
                Json::Array(vec![Json::obj([
                    ("address", Json::str(&self.token)),
                    (
                        "topics",
                        Json::Array(vec![
                            Json::str(TRANSFER_TOPIC),
                            Json::Null,
                            Json::Array(padded),
                        ]),
                    ),
                    ("fromBlock", Json::str(format!("0x{from:x}"))),
                    ("toBlock", Json::str(format!("0x{head:x}"))),
                ])]),
            )?;
            let Json::Array(logs) = logs else {
                return Err("TEST chain eth_getLogs gave no list".to_owned());
            };
            let mut w = self.watch();
            for log in &logs {
                if matches!(log.get("removed"), Some(Json::Bool(true))) {
                    continue;
                }
                let topics = match log.get("topics") {
                    Some(Json::Array(t)) => t,
                    _ => return Err("TEST chain log has no topics".to_owned()),
                };
                let topic = |i: usize| match topics.get(i) {
                    Some(Json::String(s)) => Some(s.as_str()),
                    _ => None,
                };
                let to_topic = topic(2).ok_or("TEST chain log has no recipient")?;
                let tail = |t: &str| {
                    t.get(t.len().saturating_sub(40)..)
                        .unwrap_or(t)
                        .to_lowercase()
                };
                let to = format!("0x{}", tail(to_topic));
                let Some(user_id) = w.owners.get(&to).cloned() else {
                    continue;
                };
                let units = big(str_of(log, "data")?)?;
                let Some(sender) = topic(1) else { continue };
                if units == 0 {
                    continue;
                }
                let log_index =
                    u64::try_from(big(str_of(log, "logIndex")?)?).map_err(|e| e.to_string())?;
                let tx_hash = str_of(log, "transactionHash")?.to_lowercase();
                let key = format!("bank.pay-in:usdc:{}:{tx_hash}:{log_index}", self.chain_id);
                if w.at.contains_key(&key) || w.kept.len() >= MAX_CREDITS {
                    continue;
                }
                let block =
                    u64::try_from(big(str_of(log, "blockNumber")?)?).map_err(|e| e.to_string())?;
                // Where somebody's own first block is later, what lies before it was credited, or it is found now.
                let start = w.resumed.get(&to).copied().into_iter().chain(w.first);
                if block < start.min().unwrap_or(from) {
                    continue;
                }
                let k = Kept {
                    key: key.clone(),
                    user_id,
                    tx_hash,
                    log_index,
                    amount: units_to_amount(units, self.decimals)?,
                    from: format!("0x{}", tail(sender)),
                    block,
                    seen_at: now(),
                    available_at: None,
                    move_id: None,
                    gone: false,
                };
                let at = w.kept.len();
                w.at.insert(key, at);
                w.kept.push(k);
            }
            // somebody new came in while the chain was asked: the next look starts from the first block for them
            if w.owners.len() == owners.len() && w.from == Some(from) {
                w.from = Some(head.saturating_add(1));
            }
        }
        let mut w = self.watch();
        w.last_poll_ok_at = Some(now());
        w.last_poll_error = None;
        for k in w.kept.iter_mut().filter(|k| k.available_at.is_none()) {
            if partner
                .lock()
                .board
                .read(&k.user_id, |s| s.pay_in == "held")
            {
                continue;
            }
            if head.saturating_sub(k.block).saturating_add(1) < CONFIRMATIONS {
                continue;
            }
            let mut state = partner.lock();
            if let Ok(m) = state.receive_from(
                &AccountRef::main(&k.user_id, ASSET),
                &k.key,
                k.amount,
                Some((&k.from, k.block)),
                now(),
            ) {
                // The first one opens their account now, as the next start of the bank would. A switch somebody set stays.
                state.restore_spending(&k.user_id);
                k.move_id = Some(m.id);
                k.available_at = Some(m.moved_at);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::money::format_amount;

    /// `services/svc-protocol/src/embedded-wallet/what-leaves.ts` makes it too, so that no limit counts what somebody moves into their own Spending.
    #[test]
    fn the_address_of_ada() {
        assert_eq!(address("ada"), "0x2abb9087d2ba51977377aeddf8bdfa0755fdf9ab");
    }

    #[test]
    fn units_read_at_the_tokens_places() {
        assert_eq!(format_amount(units_to_amount(1_500_000, 6).unwrap()), "1.5");
        assert_eq!(format_amount(units_to_amount(20_000_000, 6).unwrap()), "20");
        assert_eq!(format_amount(units_to_amount(1, 6).unwrap()), "0.000001");
    }

    #[test]
    fn the_rail_watches_a_loopback_chain_only_and_needs_every_setting() {
        let f = || -> Box<dyn Fetch> { Box::new(service_kit::http::UreqFetch::new()) };
        let token = "0x00000000000000000000000000000000000000AA";
        assert!(
            for_stack(
                false,
                Some("http://127.0.0.1:8545"),
                Some("31337"),
                Some(token),
                f()
            )
            .unwrap()
            .is_none()
        );
        assert!(
            for_stack(true, Some("http://127.0.0.1:8545"), None, Some(token), f())
                .unwrap()
                .is_none()
        );
        let rail = for_stack(
            true,
            Some("http://127.0.0.1:8545"),
            Some("31337"),
            Some(token),
            f(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(rail.token, token.to_lowercase());
        assert!(
            for_stack(
                true,
                Some("http://chain.example:8545"),
                Some("1"),
                Some(token),
                f()
            )
            .is_err()
        );
        assert!(
            for_stack(
                true,
                Some("http://localhost:8545"),
                Some("0"),
                Some(token),
                f()
            )
            .is_err()
        );
        assert!(
            for_stack(
                true,
                Some("http://[::1]:8545"),
                Some("1"),
                Some("0x12"),
                f()
            )
            .is_err()
        );
    }

    /// How far a chain is, and in which blocks it has a payment of 1 to one person.
    #[derive(Clone)]
    struct Chain(std::sync::Arc<Mutex<(u64, Vec<u64>)>>, &'static str);
    /// The block each chain was first looked at, over every start of the bank.
    #[derive(Clone, Default)]
    struct First(std::sync::Arc<Mutex<BTreeMap<String, u64>>>);
    impl Since for First {
        fn first(&self, _: u64, genesis: &str, now: u64) -> Result<u64, String> {
            let mut kept = self.0.lock().unwrap();
            let now = if kept.is_empty() { now } else { 0 };
            Ok(*kept.entry(genesis.to_owned()).or_insert(now))
        }
    }
    impl Fetch for Chain {
        fn fetch(
            &self,
            req: &HttpRequest,
        ) -> Result<service_kit::http::HttpResponse, service_kit::http::FetchError> {
            let (head, paid) = self.0.lock().unwrap().clone();
            let genesis = self.1;
            let body = req.body.clone().unwrap();
            let result = if body.contains("eth_blockNumber") {
                format!("\"0x{head:x}\"")
            } else if body.contains("eth_getBlockByNumber") {
                format!(r#"{{"hash":"{genesis}"}}"#)
            } else if body.contains("eth_getTransactionReceipt") {
                let hash = body.split("[\"0x").nth(1).unwrap();
                let block = u64::from_str_radix(hash.split('"').next().unwrap(), 16).unwrap();
                if paid.contains(&block) {
                    format!(r#"{{"blockNumber":"0x{block:x}"}}"#)
                } else {
                    "null".to_owned()
                }
            } else {
                let from = body.split("\"fromBlock\":\"0x").nth(1).unwrap();
                let from = u64::from_str_radix(from.split('"').next().unwrap(), 16).unwrap();
                let rows: Vec<String> = paid
                    .iter()
                    .filter(|b| **b >= from && **b <= head)
                    .map(|b| {
                        format!(
                            r#"{{"topics":["0x0","0x{0}{1}","0x{0}{2}"],"data":"0xf4240","logIndex":"0x0","blockNumber":"0x{b:x}","transactionHash":"0x{b:064x}"}}"#,
                            "0".repeat(24),
                            "a".repeat(40),
                            &address("ada")[2..]
                        )
                    })
                    .collect();
                format!("[{}]", rows.join(","))
            };
            Ok(service_kit::http::HttpResponse {
                status: 200,
                body: format!(r#"{{"result":{result}}}"#),
            })
        }
    }

    type Paper = crate::partner::journal::Paper;
    fn start(chain: &Chain, paper: &Paper) -> (PayInRail, TestPartner) {
        let rail = for_stack(
            true,
            Some("http://127.0.0.1:8545"),
            Some("31337"),
            Some("0x00000000000000000000000000000000000000aa"),
            Box::new(chain.clone()),
        )
        .unwrap()
        .unwrap();
        let partner = TestPartner::new()
            .unwrap()
            .with_journal(Box::new(paper.clone()));
        (rail, partner)
    }
    fn has(p: &TestPartner) -> String {
        format_amount(p.lock().card_available("ada", ASSET, now()).unwrap())
    }
    fn now() -> Instant {
        Instant(1_700_000_000_000)
    }
    /// A bank that has credited what was paid in block 10 and 20, and stopped before it could credit block 30.
    fn stopped() -> (Chain, Paper) {
        let (chain, paper) = (
            Chain(
                std::sync::Arc::new(Mutex::new((5, vec![10, 20, 30]))),
                "0x01",
            ),
            Paper::default(),
        );
        let (rail, partner) = start(&chain, &paper);
        rail.route("ada");
        rail.poll(&partner, now).unwrap();
        chain.0.lock().unwrap().0 = 31;
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "2");
        (chain, paper)
    }

    #[test]
    fn a_payment_that_came_while_the_bank_was_away_is_credited_and_an_old_one_never_again() {
        let (chain, paper) = stopped();
        chain.0.lock().unwrap().0 = 45;
        let (rail, partner) = start(&chain, &paper);
        for _ in 0..3 {
            rail.poll(&partner, now).unwrap();
        }
        assert_eq!(has(&partner), "3");
        let (seen, _) = rail.credits("ada");
        assert_eq!(seen.len(), 3);
        assert!(seen.iter().all(|k| k.available_at.is_some()));
        assert_eq!(start(&chain, &paper).1.lock().book.moves_held(), 3);
    }

    /// Catches: a first payment that is credited and stands in no account of theirs until the bank starts again.
    #[test]
    fn a_first_payment_opens_their_account_and_never_turns_a_switch_back() {
        let here = |set: Option<&str>| {
            let (chain, paper) = (
                Chain(std::sync::Arc::new(Mutex::new((5, vec![]))), "0x01"),
                Paper::default(),
            );
            let (rail, partner) = start(&chain, &paper);
            if let Some(custody) = set {
                let mut state = partner.lock();
                let mut sw = state.board.get("ada");
                custody.clone_into(&mut sw.custody);
                state.board.set("ada", sw);
            }
            rail.route("ada");
            rail.poll(&partner, now).unwrap();
            assert_eq!(partner.lock().holds_money_for("ada"), set == Some("off"));
            *chain.0.lock().unwrap() = (40, vec![10]);
            rail.poll(&partner, now).unwrap();
            assert_eq!(has(&partner), "1");
            partner.lock().holds_money_for("ada")
        };
        assert!(here(None));
        assert!(here(Some("off")));
        assert!(!here(Some("on")));
    }

    /// Catches: a first payment that lands while the bank starts again and is never credited, however often it starts afterwards.
    #[test]
    fn a_first_payment_around_a_start_is_credited_once() {
        // In the block before the bank stops, while it is down, and one confirmation short when it stops.
        for (paid, stops_at) in [(30, 30), (33, 30), (20, 30)] {
            for asks_again_at_once in [true, false] {
                let (chain, paper, first) = (
                    Chain(std::sync::Arc::new(Mutex::new((5, vec![]))), "0x01"),
                    Paper::default(),
                    First::default(),
                );
                let begin = || {
                    let (rail, partner) = start(&chain, &paper);
                    (rail.keeping(Box::new(first.clone())), partner)
                };
                let (rail, partner) = begin();
                rail.route("ada");
                rail.poll(&partner, now).unwrap();
                *chain.0.lock().unwrap() = (stops_at, vec![paid]);
                rail.poll(&partner, now).unwrap();
                assert_eq!(partner.lock().book.moves_held(), 0, "{paid}");
                chain.0.lock().unwrap().0 = 60;
                let (rail, partner) = begin();
                if asks_again_at_once {
                    rail.route("ada");
                }
                rail.poll(&partner, now).unwrap();
                // Whoever looks only after one more start finds it as well.
                chain.0.lock().unwrap().0 = 90;
                let (rail, partner) = begin();
                rail.poll(&partner, now).unwrap();
                rail.route("ada");
                rail.poll(&partner, now).unwrap();
                rail.poll(&partner, now).unwrap();
                assert_eq!(has(&partner), "1", "{paid}, {asks_again_at_once}");
                assert_eq!(start(&chain, &paper).1.lock().book.moves_held(), 1);
            }
        }
    }

    /// Catches: one that a later payment overtook, because the bank then looked only from that one on.
    #[test]
    fn a_missed_first_payment_is_found_although_a_later_one_was_credited() {
        let (chain, paper, first) = (
            Chain(std::sync::Arc::new(Mutex::new((5, vec![]))), "0x01"),
            Paper::default(),
            First::default(),
        );
        let (rail, partner) = start(&chain, &paper);
        rail.keeping(Box::new(first.clone()))
            .poll(&partner, now)
            .unwrap();
        // A bank without that memory misses the one in block 10 and credits the one in block 40.
        *chain.0.lock().unwrap() = (30, vec![10, 40]);
        let (rail, partner) = start(&chain, &paper);
        rail.route("ada");
        rail.poll(&partner, now).unwrap();
        chain.0.lock().unwrap().0 = 60;
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "1");
        let (rail, partner) = start(&chain, &paper);
        let rail = rail.keeping(Box::new(first));
        // The beta's own loop asks from its last look on.
        rail.resume("ada", 41);
        rail.poll(&partner, now).unwrap();
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "2");
        assert_eq!(rail.credits("ada").0.len(), 2);
    }

    /// Catches: a payment on a TEST chain that started anew, made before this bank first looked at it.
    #[test]
    fn a_new_chain_is_read_from_its_beginning_for_everybody() {
        let (paper, first) = (Paper::default(), First::default());
        let old = Chain(std::sync::Arc::new(Mutex::new((500, vec![]))), "0x01");
        let (rail, partner) = start(&old, &paper);
        rail.keeping(Box::new(first.clone()))
            .poll(&partner, now)
            .unwrap();
        let new = Chain(std::sync::Arc::new(Mutex::new((20, vec![3]))), "0x02");
        let (rail, partner) = start(&new, &paper);
        let rail = rail.keeping(Box::new(first));
        rail.poll(&partner, now).unwrap();
        rail.route("ada");
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "1");
    }

    #[test]
    fn a_chain_that_started_anew_is_read_from_its_beginning_and_the_old_payments_stay_credited() {
        let (chain, paper) = stopped();
        // Shorter than the old one, with a payment that came before this bank asked for the first time.
        *chain.0.lock().unwrap() = (24, vec![22]);
        let (rail, partner) = start(&chain, &paper);
        rail.poll(&partner, now).unwrap();
        let (coming, free) = rail
            .arriving("ada", || {
                partner.lock().card_available("ada", ASSET, now()).unwrap()
            })
            .unwrap();
        assert_eq!(format_amount(free), "2");
        assert_eq!(format_amount(coming.seen), "1");
        assert_eq!(format_amount(coming.waiting), "1");
        chain.0.lock().unwrap().0 = 34;
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "3");
        assert_eq!(rail.credits("ada").0.len(), 3);
        // The next start still tells the two chains apart.
        let (rail, partner) = start(&chain, &paper);
        rail.poll(&partner, now).unwrap();
        rail.poll(&partner, now).unwrap();
        assert_eq!(has(&partner), "3");
        let (coming, _) = rail.arriving("ada", || Amount::ZERO).unwrap();
        assert_eq!(format_amount(coming.seen), "1");
    }
}
