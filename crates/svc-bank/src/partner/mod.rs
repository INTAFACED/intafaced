pub mod cash_leg;
pub mod custody;
pub mod day;
pub mod desks;
pub mod door;
pub mod journal;
pub mod past;
pub mod pay_in;
pub mod record;
pub mod router;
pub(crate) mod statement;
pub mod switches;
pub mod tool_door;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, OnceLock};

use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use crate::errors::{BankError, Refusal};
use desks::PurchaseDesk;
use journal::{Entry, Journal, Kind, Unwritten};
use switches::{Board, Switches};

/// The TEST partner bank's name for itself on the journeys' own stack.
pub const TEST_LABEL: &str = "TEST partner bank";
static NAME: OnceLock<&'static str> = OnceLock::new();

/// The name a customer reads for the partner. A stack served on a public origin names it in
/// `BANK_TEST_PARTNER_LABEL` (project-state#4973), so its customers read no TEST label; any other keeps `TEST_LABEL`.
pub fn label() -> &'static str {
    NAME.get().copied().unwrap_or(TEST_LABEL)
}

/// Sets the partner's name once, at wiring. A blank or missing setting keeps `TEST_LABEL`.
pub fn set_label(setting: Option<&str>) {
    if let Some(name) = named(setting) {
        let _ = NAME.set(Box::leak(name.into_boxed_str()));
    }
}

fn named(setting: Option<&str>) -> Option<String> {
    setting
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
}
/// The most moves the book keeps (`MAX_MOVES`); past it a move refuses `bank.partner_unavailable`.
pub const MAX_MOVES: usize = 200_000;
pub const STALE_AFTER_MS: i64 = 60_000;
/// TEST values, all of them here. What may leave Spending in a day to people, shops and banks.
pub const DAILY_SEND: &str = "1000";
/// What may be set aside for bills in a day, counted by itself.
pub const DAILY_BILLS: &str = "5000";
/// What of it may go at once to somebody never paid before, all of them together in a day. The rest waits `NEW_PAYEE_WAIT_MS`.
pub const NEW_PAYEE_FREE: &str = "1000";
pub const NEW_PAYEE_WAIT_MS: i64 = 86_400_000;
pub const SEND_FEE: &str = "0";
pub const SEND_OUT_FEE: &str = "1";
pub const MERCHANT: &str = "partner:test-merchant";
pub const PAYOUTS_OWNER: &str = "partner:outbound-payments";
pub const PAY_INS_OWNER: &str = "partner:incoming-payments";
pub const FEES_OWNER: &str = "partner:fees";
pub const CARD_HOLDS_OWNER: &str = "partner:card-holds";
pub const CARD_NETWORK_OWNER: &str = "partner:card-network";
pub const PARTNER_ID: &str = "test-partner";
pub const CLOSURE_PAYOUT_KEY: &str = "bank.closure.payout:";
pub const REFUSED_OUTSIDE_DEV_TEST: &str = "BANK_TEST_PARTNER=test is the TEST partner bank and ramp: it holds no money and stands in for no real partner; it runs only with APP_ENV exactly dev or test.";

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct AccountRef {
    pub user_id: String,
    pub asset_id: String,
    pub space_id: Option<String>,
}

impl AccountRef {
    pub fn main(user_id: &str, asset_id: &str) -> AccountRef {
        AccountRef {
            user_id: user_id.to_owned(),
            asset_id: asset_id.to_owned(),
            space_id: None,
        }
    }

    pub fn key(&self) -> String {
        format!(
            "{}|{}|{}",
            self.user_id,
            self.asset_id,
            self.space_id.as_deref().unwrap_or("main")
        )
    }
}

pub fn payouts_account(asset_id: &str) -> AccountRef {
    AccountRef::main(PAYOUTS_OWNER, asset_id)
}

pub fn pay_ins_account(asset_id: &str) -> AccountRef {
    AccountRef::main(PAY_INS_OWNER, asset_id)
}

pub fn fees_account(asset_id: &str) -> AccountRef {
    AccountRef::main(FEES_OWNER, asset_id)
}

pub fn card_holds_account(asset_id: &str) -> AccountRef {
    AccountRef::main(CARD_HOLDS_OWNER, asset_id)
}

pub fn card_network_account(asset_id: &str) -> AccountRef {
    AccountRef::main(CARD_NETWORK_OWNER, asset_id)
}

pub fn is_card_move(from: &AccountRef, to: &AccountRef) -> bool {
    let card = |owner: &str| owner == CARD_HOLDS_OWNER || owner == CARD_NETWORK_OWNER;
    card(&from.user_id) || card(&to.user_id)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CardStep {
    Hold,
    Release,
    Capture,
    Refund,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payee {
    pub name: String,
    pub iban: String,
    pub amount: Amount,
    pub reference: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoveRequest {
    pub key: String,
    pub from: AccountRef,
    pub to: AccountRef,
    pub amount: Amount,
    pub payees: Option<Vec<Payee>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    pub id: String,
    pub key: String,
    pub from: AccountRef,
    pub to: AccountRef,
    pub amount: Amount,
    pub moved_at: Instant,
    pub label: &'static str,
    pub payees: Option<Vec<Payee>>,
    pub sent_to: Option<SentTo>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentTo {
    pub network_id: String,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendOutRequest {
    pub key: String,
    pub from: AccountRef,
    pub amount: Amount,
    pub fee: Amount,
    pub sent_to: SentTo,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Balance {
    pub account: AccountRef,
    pub amount: Option<Amount>,
    pub as_of: Option<Instant>,
    pub unavailable: bool,
    pub label: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendLimits {
    pub asset_id: String,
    pub daily_send: Amount,
    pub used_today: Amount,
    pub send_fee: Option<Amount>,
    pub as_of: Instant,
    pub label: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaymentRequest {
    pub key: String,
    pub from: AccountRef,
    pub method: String,
    pub recipient: (String, String, String),
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payment {
    pub id: String,
    pub key: String,
    pub from: AccountRef,
    pub method: String,
    pub amount: Amount,
    pub state: &'static str,
    pub version: i64,
    pub previous: Option<&'static str>,
    pub changed_at: Instant,
    pub label: &'static str,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MovesQuery {
    pub limit: usize,
    pub before: Option<String>,
    pub asset_id: Option<String>,
    pub pay_ins: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub accounts: Vec<(AccountRef, Amount)>,
    pub moves: Vec<Move>,
}

/// The fee of a payment to outside is a move of its own, beside the payment.
fn fee_key(key: &str) -> String {
    format!("{key}:fee")
}

pub fn refuse(code: &str, message: impl Into<String>) -> Refusal {
    let message = message.into();
    match BankError::new(code, message.clone()) {
        Some(e) => Refusal::Bank(e),
        None => Refusal::Other(format!(
            "svc-bank in Rust: {code} is no BankError code: {message}"
        )),
    }
}

pub fn partner_down() -> Refusal {
    refuse(
        "bank.partner_unavailable",
        "The partner bank is not answering. Nothing was sent or changed.",
    )
}

pub fn move_conflict(key: &str) -> Refusal {
    refuse(
        "bank.partner_move_conflict",
        format!(
            "The partner already holds a different move under {key}, so this one was not made."
        ),
    )
}

fn reply_lost() -> Refusal {
    refuse(
        "bank.partner_reply_lost",
        "The partner bank did not answer, so whether this move was made is not known. Try again with the same request: it is made at most once.",
    )
}

fn amount_invalid(message: &str) -> Refusal {
    refuse("bank.partner_amount_invalid", message)
}

pub fn balance_not_known(label: &str) -> Refusal {
    refuse(
        "bank.partner_balance_not_known",
        format!("{label} has not reported this balance, so it is not known."),
    )
}

fn add(a: Amount, b: Amount) -> Result<Amount, Refusal> {
    a.checked_add(b)
        .ok_or_else(|| amount_invalid("A partner figure past what the TEST book holds."))
}

fn sub(a: Amount, b: Amount) -> Result<Amount, Refusal> {
    a.checked_sub(b)
        .ok_or_else(|| amount_invalid("A partner figure past what the TEST book holds."))
}

fn fixed(text: &str) -> Amount {
    parse_amount(text).unwrap_or(Amount::ZERO)
}

#[derive(Debug, Default)]
pub struct Book {
    // A payment from an older reserve which counted against today's send limit.
    counted_at_dispatch: HashMap<String, door::Way>,
    early_payments: HashSet<String>,
    held: Vec<(AccountRef, Amount)>,
    at: HashMap<String, usize>,
    by_key: HashMap<String, Move>,
    by_person: HashMap<String, Vec<Move>>,
    seq: u64,
    boot: String,
    /// Where the moves last. Without one the book lives as long as its process.
    journal: Option<Box<dyn Journal>>,
    day_claims: HashMap<String, i64>,
    /// How many rows of the journal this book has counted.
    read: i64,
    /// There may be rows that this book hasn't counted yet. Until it has read them it says nothing and moves nothing.
    behind: bool,
}

impl Book {
    fn new(boot: String) -> Book {
        Book {
            boot,
            ..Book::default()
        }
    }

    pub fn amount(&self, account: &AccountRef) -> Amount {
        self.at
            .get(&account.key())
            .and_then(|i| self.held.get(*i))
            .map_or(Amount::ZERO, |(_, a)| *a)
    }

    pub fn holding(&self, account: &AccountRef) -> Option<Amount> {
        self.at
            .get(&account.key())
            .and_then(|i| self.held.get(*i))
            .map(|(_, a)| *a)
    }

    pub fn add(&mut self, account: &AccountRef, delta: Amount) -> Result<(), Refusal> {
        let key = account.key();
        match self.at.get(&key).copied() {
            Some(i) => {
                if let Some((_, held)) = self.held.get_mut(i) {
                    *held = add(*held, delta)?;
                }
            }
            None => {
                self.at.insert(key, self.held.len());
                self.held.push((account.clone(), delta));
            }
        }
        Ok(())
    }

    pub fn next_id(&mut self, kind: &str) -> String {
        self.seq = self.seq.saturating_add(1);
        format!("test-partner-{kind}-{}-{:012}", self.boot, self.seq)
    }

    pub fn note(&mut self, user_id: &str, entry: Move) {
        self.by_person
            .entry(user_id.to_owned())
            .or_default()
            .push(entry);
    }

    pub fn remember(&mut self, m: Move) {
        // A split capture moves from the holding account to the network. Link it
        // to the original owner's history as well, including on partner replay.
        if m.from.user_id == CARD_HOLDS_OWNER
            && m.to.user_id == CARD_NETWORK_OWNER
            && let Some((purchase, _)) = m
                .key
                .strip_prefix("card.partner.notice:")
                .and_then(|tail| tail.split_once(':'))
            && let Some(owner) = self
                .by_key(&format!(
                    "card.partner.notice:{purchase}:{purchase}:card_hold"
                ))
                .map(|h| h.from.user_id.clone())
        {
            self.note(&owner, m.clone());
        }
        self.by_key.insert(m.key.clone(), m.clone());
        if m.from.user_id == m.to.user_id {
            self.note(&m.from.user_id.clone(), m);
        } else {
            self.note(&m.from.user_id.clone(), m.clone());
            self.note(&m.to.user_id.clone(), m);
        }
    }

    pub fn by_key(&self, key: &str) -> Option<&Move> {
        self.by_key.get(key)
    }

    pub fn moves_with_prefix_in_period(
        &self,
        prefix: &str,
        from: Instant,
        to: Instant,
    ) -> Vec<Move> {
        self.by_key
            .values()
            .filter(|m| m.key.starts_with(prefix) && m.moved_at >= from && m.moved_at < to)
            .cloned()
            .collect()
    }

    /// Whether it outlives this process.
    pub fn lasts(&self) -> bool {
        self.journal.is_some()
    }

    pub fn with_prefix<'a>(&'a self, prefix: &'a str) -> impl Iterator<Item = &'a Move> {
        self.by_key
            .values()
            .filter(move |m| m.key.starts_with(prefix))
    }

    pub fn moves_held(&self) -> usize {
        self.by_key.len()
    }

    pub fn person(&self, user_id: &str) -> &[Move] {
        self.by_person.get(user_id).map_or(&[], Vec::as_slice)
    }

    pub fn accounts(&self) -> &[(AccountRef, Amount)] {
        &self.held
    }

    /// Writes these moves down, all or none, and only then counts them. The one way in which money moves in this book.
    fn commit(&mut self, entries: Vec<Entry>) -> Result<(), Refusal> {
        if self.behind {
            return Err(partner_down());
        }
        // What can't be counted isn't written either.
        for e in &entries {
            add(self.amount(&e.made.to), e.made.amount)?;
            sub(self.amount(&e.made.from), e.made.amount)?;
        }
        if let Some(journal) = &mut self.journal {
            match journal.write_claimed(self.read.saturating_add(1), &entries, &self.day_claims) {
                Ok(()) => {}
                Err(Unwritten::No) => return Err(partner_down()),
                Err(Unwritten::Behind) => {
                    self.behind = true;
                    return Err(partner_down());
                }
                Err(Unwritten::Unsure) => {
                    self.behind = true;
                    return Err(reply_lost());
                }
            }
        }
        for e in entries {
            self.count(e)?;
        }
        Ok(())
    }

    /// Counts one move that is written down.
    fn count(&mut self, e: Entry) -> Result<(), Refusal> {
        self.read = self.read.saturating_add(1);
        let m = e.made;
        if e.kind == Kind::Move {
            let tag = e.detail.first().map(String::as_str);
            if matches!(tag, Some("dated-early" | "dated-early-reserved")) {
                self.early_payments.insert(m.key.clone());
            }
            let counted = match tag {
                Some("dated-today" | "dated-early") => Some(door::Way::Away),
                Some("dated-resumed") => Some(door::Way::SetAside),
                _ => None,
            };
            if let Some(way) = counted {
                self.counted_at_dispatch.insert(m.key.clone(), way);
            }
        }
        // What comes in from outside, or goes back there, has only one side in this book.
        if matches!(e.kind, Kind::Move | Kind::Payment | Kind::Return) {
            self.add(&m.from, sub(Amount::ZERO, m.amount)?)?;
        }
        if e.kind != Kind::Return {
            self.add(&m.to, m.amount)?;
        }
        match e.kind {
            Kind::Move | Kind::Payment | Kind::PayIn => self.remember(m),
            Kind::Fund | Kind::Purchase => self.note(&m.to.user_id.clone(), m),
            Kind::Return => self.note(&m.from.user_id.clone(), m),
            Kind::Open => {}
        }
        Ok(())
    }

    fn made(
        &mut self,
        key: &str,
        from: &AccountRef,
        to: &AccountRef,
        amount: Amount,
        now: Instant,
    ) -> Move {
        Move {
            id: self.next_id("move"),
            key: key.to_owned(),
            from: from.clone(),
            to: to.clone(),
            amount,
            moved_at: now,
            label: label(),
            payees: None,
            sent_to: None,
        }
    }

    pub fn transfer(
        &mut self,
        key: &str,
        from: &AccountRef,
        to: &AccountRef,
        amount: Amount,
        now: Instant,
    ) -> Result<Move, Refusal> {
        let m = self.made(key, from, to, amount, now);
        self.keep(Kind::Move, m, Vec::new())
    }

    fn keep(&mut self, kind: Kind, made: Move, detail: Vec<String>) -> Result<Move, Refusal> {
        let m = made.clone();
        self.commit(vec![Entry { kind, made, detail }])?;
        Ok(m)
    }

    fn pay_in(
        &mut self,
        kind: Kind,
        account: &AccountRef,
        key: &str,
        amount: Amount,
        detail: Vec<String>,
        now: Instant,
    ) -> Result<Move, Refusal> {
        let m = self.made(
            key,
            &pay_ins_account(&account.asset_id),
            account,
            amount,
            now,
        );
        self.keep(kind, m, detail)
    }
}

#[derive(Debug)]
pub struct State {
    pub board: Board,
    pub book: Book,
    funds: HashMap<String, (String, Amount)>,
    restricted: HashSet<String>,
    last_given: HashMap<String, (u64, Balance)>,
    last_order: BTreeMap<u64, String>,
    last_seq: u64,
    payments: Vec<(PaymentRequest, Payment)>,
    pub purchases: PurchaseDesk,
    send_fee: Amount,
    /// What came in from the chain before this process began: who sent it, and its block.
    pub(crate) arrived: Vec<(Move, String, u64)>,
    /// The last time the journal was asked and had no answer.
    asked_at: Option<std::time::Instant>,
}

/// So long a journal that didn't answer isn't asked again: everybody waits for that answer.
const ASK_AGAIN: std::time::Duration = std::time::Duration::from_secs(1);

#[derive(Debug)]
pub struct TestPartner {
    state: Mutex<State>,
    /// Who counts what leaves their wallet beside what leaves here. `None`: the bank's own limit stands alone.
    day: Option<day::Day>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Funding {
    pub fund_id: String,
    pub asset_id: String,
    pub amount: Amount,
}

fn payees_key(p: Option<&Vec<Payee>>) -> String {
    p.map_or_else(String::new, |list| {
        list.iter()
            .map(|p| {
                format!(
                    "{}\u{0}{}\u{0}{}\u{0}{:?}",
                    p.name,
                    p.iban,
                    p.amount.scaled(),
                    p.reference
                )
            })
            .collect::<Vec<_>>()
            .join("\u{1}")
    })
}

pub const TEST_BILLERS: [(&str, &str, &str, &str); 3] = [
    ("test-biller-water", "TEST Water", "GB", "utilities"),
    ("test-biller-energy", "TEST Energy", "GB", "utilities"),
    ("test-biller-phone", "TEST Phone", "GB", "telecom"),
];

impl State {
    pub fn billers(
        &self,
        user_id: &str,
        query: &str,
    ) -> Result<Vec<(&'static str, &'static str, &'static str, &'static str)>, Refusal> {
        if self.board.read(user_id, |s| s.bank_rail != "test") {
            return Err(refuse(
                "rail.bank",
                "A bill payment needs rail.bank. It is switched off in this build.",
            ));
        }
        let q = query.trim().to_lowercase();
        Ok(TEST_BILLERS
            .iter()
            .filter(|b| q.is_empty() || b.1.to_lowercase().contains(&q))
            .copied()
            .collect())
    }

    fn new(boot: String) -> State {
        State {
            board: Board::default(),
            book: Book::new(boot),
            funds: HashMap::new(),
            restricted: HashSet::new(),
            last_given: HashMap::new(),
            last_order: BTreeMap::new(),
            last_seq: 0,
            payments: Vec::new(),
            purchases: PurchaseDesk::default(),
            send_fee: fixed(SEND_FEE),
            arrived: Vec::new(),
            asked_at: None,
        }
    }

    /// Reads what others have written since, or everything at the start. Until that worked the partner is down.
    fn catch_up(&mut self) {
        if !self.book.behind || self.asked_at.is_some_and(|at| at.elapsed() < ASK_AGAIN) {
            return;
        }
        let next = self.book.read.saturating_add(1);
        let rows = match &mut self.book.journal {
            Some(journal) => journal.from(next),
            None => Ok(Vec::new()),
        };
        // A row that can't be read or counted leaves the partner down: a balance without it would be wrong.
        self.asked_at = Some(std::time::Instant::now());
        let Ok(rows) = rows else { return };
        for e in rows {
            if self.again(e).is_err() {
                return;
            }
        }
        self.asked_at = None;
        self.book.behind = false;
    }

    /// One written row, and what this process has to know of it besides the money.
    fn again(&mut self, e: Entry) -> Result<(), Refusal> {
        let m = e.made.clone();
        let words: Vec<&str> = e.detail.iter().map(String::as_str).collect();
        let user = m.to.user_id.clone();
        match (e.kind, words.as_slice()) {
            (Kind::Fund | Kind::Open, [fund_id]) => {
                self.funds.insert(
                    format!("{user}|{fund_id}"),
                    (m.to.asset_id.clone(), m.amount),
                );
            }
            (Kind::Purchase, [key, paid_by]) => {
                self.purchases.credited(&m, key, paid_by);
            }
            (Kind::Return, [key]) => self.purchases.returned(&m, key),
            (Kind::Payment, [id, method, name, account, bank]) => {
                let owned = |s: &str| s.to_owned();
                self.payments.push((
                    PaymentRequest {
                        key: m.key.clone(),
                        from: m.from.clone(),
                        method: owned(method),
                        recipient: (owned(name), owned(account), owned(bank)),
                        amount: m.amount,
                    },
                    Payment {
                        id: owned(id),
                        key: m.key.clone(),
                        from: m.from.clone(),
                        method: owned(method),
                        amount: m.amount,
                        state: "pending",
                        version: 1,
                        previous: None,
                        changed_at: m.moved_at,
                        label: label(),
                    },
                ));
            }
            (Kind::PayIn, [from, block]) => {
                let block = block.parse().map_err(|_| partner_down())?;
                self.arrived.push((m.clone(), (*from).to_owned(), block));
            }
            (Kind::Fund | Kind::Purchase | Kind::Return | Kind::Payment, _) => {
                return Err(partner_down());
            }
            (Kind::Move | Kind::PayIn | Kind::Open, _) => {}
        }
        // Whoever got money here has it here: that switch isn't written down, and without it nobody would find it again.
        if matches!(
            e.kind,
            Kind::Fund | Kind::PayIn | Kind::Open | Kind::Purchase
        ) {
            self.restore_spending(&user);
        }
        self.book.count(e)
    }

    /// The durable book proves ownership, but never overrides an explicit switch.
    pub(crate) fn restore_spending(&mut self, user: &str) {
        if !self.board.knows(user) {
            let mut sw = self.board.get(user);
            "off".clone_into(&mut sw.custody);
            self.board.set(user, sw);
        }
    }

    /// Refuses while a move may be written that this book hasn't counted. "There is no such move" is no answer until then.
    pub fn sure(&self) -> Result<(), Refusal> {
        if self.book.behind {
            Err(partner_down())
        } else {
            Ok(())
        }
    }

    pub(crate) fn holds_money_for(&self, user_id: &str) -> bool {
        self.board.read(user_id, |s| s.custody == "off")
    }

    pub(crate) fn down(&self, user_id: &str) -> bool {
        self.book.behind || self.board.read(user_id, |s| s.down)
    }

    pub fn report(&mut self, account: &AccountRef, now: Instant) -> Balance {
        let key = account.key();
        let sw = self.board.get(&account.user_id);
        if self.down(&account.user_id) {
            return match self.last_given.get(&key) {
                Some((_, last)) => Balance {
                    unavailable: true,
                    ..last.clone()
                },
                None => Balance {
                    account: account.clone(),
                    amount: None,
                    as_of: None,
                    unavailable: true,
                    label: label(),
                },
            };
        }
        if sw.figures == "unknown" {
            return Balance {
                account: account.clone(),
                amount: None,
                as_of: None,
                unavailable: false,
                label: label(),
            };
        }
        let as_of = if sw.figures == "stale" {
            Instant(now.0.saturating_sub(STALE_AFTER_MS.saturating_mul(2)))
        } else {
            now
        };
        let given = Balance {
            account: account.clone(),
            amount: Some(self.book.amount(account)),
            as_of: Some(as_of),
            unavailable: false,
            label: label(),
        };
        if let Some((at, _)) = self.last_given.remove(&key) {
            self.last_order.remove(&at);
        }
        self.last_seq = self.last_seq.saturating_add(1);
        self.last_order.insert(self.last_seq, key.clone());
        self.last_given.insert(key, (self.last_seq, given.clone()));
        if self.last_given.len() > switches::MAX_PEOPLE.saturating_mul(4)
            && let Some((_, oldest)) = self.last_order.pop_first()
        {
            self.last_given.remove(&oldest);
        }
        given
    }

    pub fn move_raw(&mut self, req: &MoveRequest, now: Instant) -> Result<Move, Refusal> {
        self.move_as(Kind::Move, Vec::new(), req, now)
    }

    fn move_as(
        &mut self,
        kind: Kind,
        detail: Vec<String>,
        req: &MoveRequest,
        now: Instant,
    ) -> Result<Move, Refusal> {
        if let Some(prior) = self.book.by_key(&req.key) {
            if prior.from != req.from
                || prior.to != req.to
                || prior.amount != req.amount
                || payees_key(prior.payees.as_ref()) != payees_key(req.payees.as_ref())
            {
                return Err(move_conflict(&req.key));
            }
            return Ok(prior.clone());
        }
        let person = if req.from.user_id == PAYOUTS_OWNER {
            req.to.user_id.clone()
        } else {
            req.from.user_id.clone()
        };
        if self.down(&person) {
            return Err(partner_down());
        }
        if !req.key.starts_with(CLOSURE_PAYOUT_KEY)
            && (self.restricted.contains(&req.from.user_id)
                || self.restricted.contains(&req.to.user_id))
        {
            return Err(refuse(
                "bank.account_restricted",
                "This bank account is closing or closed, so the partner bank makes no move in or out of it. Nothing was moved.",
            ));
        }
        if self.book.moves_held() >= MAX_MOVES {
            return Err(partner_down());
        }
        if req.amount <= Amount::ZERO {
            return Err(amount_invalid("A partner move needs an amount above zero."));
        }
        if let Some(payees) = &req.payees {
            let mut sum: Amount = Amount::ZERO;
            for p in payees {
                sum = add(sum, p.amount)?;
            }
            if payees.is_empty()
                || payees.iter().any(|p| p.amount <= Amount::ZERO)
                || sum != req.amount
            {
                return Err(amount_invalid(
                    "A payout’s recipients must add up to its amount exactly. Nothing was moved.",
                ));
            }
        }
        if req.from.asset_id != req.to.asset_id {
            return Err(refuse(
                "bank.asset_mismatch",
                "A partner move stays in one currency; convert first.",
            ));
        }
        if req.from == req.to {
            return Err(refuse(
                "bank.same_space",
                "A transfer needs two different spaces",
            ));
        }
        let has = self.book.amount(&req.from);
        if has < req.amount {
            return Err(refuse(
                "bank.partner_insufficient_funds",
                format!(
                    "The partner reports {} {} in this account, less than {}. Nothing was moved.",
                    format_amount(has),
                    req.from.asset_id,
                    format_amount(req.amount)
                ),
            ));
        }
        let back = self.held_back(&req.from, now);
        let free = sub(has, back)?;
        if back > Amount::ZERO && free < req.amount {
            return Err(refuse(
                "bank.partner_insufficient_funds",
                format!(
                    "The partner holds back {} {} of a purchase until its release time, so {} can move now, less than {}. Nothing was moved.",
                    format_amount(back),
                    req.from.asset_id,
                    format_amount(free),
                    format_amount(req.amount)
                ),
            ));
        }
        let mut m = self
            .book
            .made(&req.key, &req.from, &req.to, req.amount, now);
        m.payees.clone_from(&req.payees);
        let m = self.book.keep(kind, m, detail)?;
        if self.board.read(&person, |s| s.next_reply == "lost") {
            let mut sw = self.board.get(&person);
            "answered".clone_into(&mut sw.next_reply);
            self.board.set(&person, sw);
            return Err(reply_lost());
        }
        Ok(m)
    }

    pub fn send_out_fee(&self, user_id: &str) -> Option<Amount> {
        self.board
            .read(user_id, |s| s.fee == "known")
            .then(|| fixed(SEND_OUT_FEE))
    }

    pub fn free_now(&mut self, account: &AccountRef, now: Instant) -> Result<Amount, Refusal> {
        let has = self.book.amount(account);
        let back = self.held_back(account, now);
        Ok(if has > back {
            sub(has, back)?
        } else {
            Amount::ZERO
        })
    }

    pub fn send_out(&mut self, req: &SendOutRequest, now: Instant) -> Result<Move, Refusal> {
        let to = payouts_account(&req.from.asset_id);
        let fee_key = fee_key(&req.key);
        if let Some(prior) = self.book.by_key(&req.key) {
            let fee_same = self.book.by_key(&fee_key).map(|f| f.amount) == Some(req.fee)
                || (req.fee == Amount::ZERO && self.book.by_key(&fee_key).is_none());
            if prior.from != req.from
                || prior.to != to
                || prior.amount != req.amount
                || prior.sent_to.as_ref() != Some(&req.sent_to)
                || !fee_same
            {
                return Err(move_conflict(&req.key));
            }
            return Ok(prior.clone());
        }
        let person = req.from.user_id.clone();
        if self.down(&person) {
            return Err(partner_down());
        }
        if self.restricted.contains(&person) {
            return Err(refuse(
                "bank.account_restricted",
                "This bank account is closing or closed, so the partner bank makes no move in or out of it. Nothing was moved.",
            ));
        }
        if self.book.moves_held().saturating_add(2) > MAX_MOVES {
            return Err(partner_down());
        }
        if req.amount <= Amount::ZERO || req.fee < Amount::ZERO {
            return Err(amount_invalid("A partner move needs an amount above zero."));
        }
        let total = add(req.amount, req.fee)?;
        let free = self.free_now(&req.from, now)?;
        if free < total {
            return Err(refuse(
                "bank.partner_insufficient_funds",
                format!(
                    "The partner lets {} {} go now, less than {} with its fee. Nothing was moved.",
                    format_amount(free),
                    req.from.asset_id,
                    format_amount(total)
                ),
            ));
        }
        self.known(&person)?;
        self.within_today(&req.from, door::Way::Away, total, now)?;
        let fees = fees_account(&req.from.asset_id);
        let mut m = self.book.made(&req.key, &req.from, &to, req.amount, now);
        m.sent_to = Some(req.sent_to.clone());
        let mut both = vec![Entry {
            kind: Kind::Move,
            made: m.clone(),
            detail: Vec::new(),
        }];
        if req.fee > Amount::ZERO {
            both.push(Entry {
                kind: Kind::Move,
                made: self.book.made(&fee_key, &req.from, &fees, req.fee, now),
                detail: Vec::new(),
            });
        }
        self.book.commit(both)?;
        if self.board.read(&person, |s| s.next_reply == "lost") {
            let mut sw = self.board.get(&person);
            "answered".clone_into(&mut sw.next_reply);
            self.board.set(&person, sw);
            return Err(reply_lost());
        }
        Ok(m)
    }

    fn held_back(&mut self, account: &AccountRef, now: Instant) -> Amount {
        let expired = self
            .board
            .read(&account.user_id, |s| s.purchase_hold == "expired");
        self.purchases.held_back(account, expired, now)
    }

    pub fn moves(&self, user_id: &str, q: &MovesQuery) -> Vec<Move> {
        let mut out = Vec::new();
        let mut passed = q.before.is_none();
        for m in self.book.person(user_id).iter().rev() {
            if out.len() >= q.limit {
                break;
            }
            if !passed {
                if Some(&m.id) == q.before.as_ref() {
                    passed = true;
                }
                continue;
            }
            let pay_in = m.from.user_id == PAY_INS_OWNER || m.to.user_id == PAY_INS_OWNER;
            if pay_in && !q.pay_ins {
                continue;
            }
            if is_card_move(&m.from, &m.to) {
                continue;
            }
            if q.asset_id.as_ref().is_none_or(|a| *a == m.from.asset_id) {
                out.push(m.clone());
            }
        }
        out
    }

    pub fn open_currency(
        &mut self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<Balance, Refusal> {
        if self.down(user_id) {
            return Err(partner_down());
        }
        let account = AccountRef::main(user_id, asset_id);
        if self.book.holding(&account).is_none() {
            let key = format!("open:{}", account.key());
            self.book
                .pay_in(Kind::Open, &account, &key, Amount::ZERO, Vec::new(), now)?;
        }
        Ok(self.report(&account, now))
    }

    pub fn limits(
        &self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<SendLimits, Refusal> {
        Ok(SendLimits {
            asset_id: asset_id.to_owned(),
            daily_send: fixed(DAILY_SEND),
            used_today: self.left_lately(user_id, asset_id, door::Way::Away, now)?,
            send_fee: self
                .board
                .read(user_id, |s| s.fee == "known")
                .then_some(self.send_fee),
            as_of: now,
            label: label(),
        })
    }

    pub fn pay(&mut self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {
        if let Some((asked, prior)) = self.payments.iter().find(|(r, _)| r.key == req.key) {
            if asked.from != req.from
                || asked.amount != req.amount
                || asked.method != req.method
                || asked.recipient != req.recipient
            {
                return Err(move_conflict(&req.key));
            }
            return Ok(prior.clone());
        }
        let booked = self.book.by_key(&req.key).is_some();
        if !booked
            && self
                .board
                .read(&req.from.user_id, |s| s.bank_rail != "test")
        {
            let rail = if req.method == "ach" {
                "ACH"
            } else {
                "instant"
            };
            return Err(refuse(
                "rail.bank",
                format!("An {rail} payment needs rail.bank. It is switched off in this build."),
            ));
        }
        if !booked && !self.down(&req.from.user_id) {
            self.known(&req.from.user_id)?;
            self.within_today(&req.from, door::Way::Away, req.amount, now)?;
        }
        if self.payments.len() >= MAX_MOVES {
            return Err(partner_down());
        }
        let made = Payment {
            id: self.book.next_id("payment"),
            key: req.key.clone(),
            from: req.from.clone(),
            method: req.method.clone(),
            amount: req.amount,
            state: "pending",
            version: 1,
            previous: None,
            changed_at: now,
            label: label(),
        };
        let (name, account, bank) = req.recipient.clone();
        self.move_as(
            Kind::Payment,
            vec![made.id.clone(), req.method.clone(), name, account, bank],
            &MoveRequest {
                key: req.key.clone(),
                from: req.from.clone(),
                to: payouts_account(&req.from.asset_id),
                amount: req.amount,
                payees: None,
            },
            now,
        )?;
        self.payments.push((req.clone(), made.clone()));
        Ok(made)
    }

    pub fn receive(
        &mut self,
        account: &AccountRef,
        key: &str,
        amount: Amount,
        now: Instant,
    ) -> Result<Move, Refusal> {
        self.receive_from(account, key, amount, None, now)
    }

    /// `sent`: who sent it on the chain, and in which block it arrived.
    pub(crate) fn receive_from(
        &mut self,
        account: &AccountRef,
        key: &str,
        amount: Amount,
        sent: Option<(&str, u64)>,
        now: Instant,
    ) -> Result<Move, Refusal> {
        if let Some(prior) = self.book.by_key(key) {
            if prior.to != *account || prior.amount != amount || prior.from.user_id != PAY_INS_OWNER
            {
                return Err(move_conflict(key));
            }
            return Ok(prior.clone());
        }
        if self.down(&account.user_id) {
            return Err(partner_down());
        }
        if self.restricted.contains(&account.user_id) {
            return Err(refuse(
                "bank.account_restricted",
                "This bank account is closing or closed, so the partner bank takes no payment into it.",
            ));
        }
        if self.book.moves_held() >= MAX_MOVES {
            return Err(partner_down());
        }
        if amount <= Amount::ZERO {
            return Err(amount_invalid("A payment in needs an amount above zero."));
        }
        self.book.pay_in(
            Kind::PayIn,
            account,
            key,
            amount,
            sent.map_or_else(Vec::new, |(from, block)| {
                vec![from.to_owned(), block.to_string()]
            }),
            now,
        )
    }

    pub(crate) fn was_funded(&self, user: &str, id: &str) -> bool {
        self.funds.contains_key(&format!("{user}|{id}"))
    }

    pub fn fund(&mut self, user_id: &str, f: &Funding, now: Instant) -> Result<Balance, Refusal> {
        let account = AccountRef::main(user_id, &f.asset_id);
        let fund_key = format!("{user_id}|{}", f.fund_id);
        if let Some((asset, amount)) = self.funds.get(&fund_key) {
            if *asset != f.asset_id || *amount != f.amount {
                return Err(move_conflict(&f.fund_id));
            }
            return Ok(self.funded(&account, now));
        }
        if self.down(user_id) {
            return Err(partner_down());
        }
        if self.restricted.contains(user_id) {
            return Err(refuse(
                "bank.account_restricted",
                "This bank account is closing or closed, so the partner bank takes no payment into it.",
            ));
        }
        if f.amount <= Amount::ZERO {
            return Err(amount_invalid("TEST funding needs an amount above zero."));
        }
        self.book.pay_in(
            Kind::Fund,
            &account,
            &format!("pay-in:{fund_key}"),
            f.amount,
            vec![f.fund_id.clone()],
            now,
        )?;
        self.funds.insert(fund_key, (f.asset_id.clone(), f.amount));
        Ok(self.funded(&account, now))
    }

    /// Under this name nothing was owed, and that is written down like a grant: whoever asks for money under it later, after a start for
    /// example, is told that it was settled. Otherwise what came in since would be granted on top of itself.
    pub(crate) fn fund_nothing(
        &mut self,
        user_id: &str,
        fund_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<(), Refusal> {
        if self.was_funded(user_id, fund_id) {
            return Ok(());
        }
        if self.down(user_id) {
            return Err(partner_down());
        }
        let fund_key = format!("{user_id}|{fund_id}");
        self.book.pay_in(
            Kind::Open,
            &AccountRef::main(user_id, asset_id),
            &format!("pay-in:{fund_key}"),
            Amount::ZERO,
            vec![fund_id.to_owned()],
            now,
        )?;
        self.funds
            .insert(fund_key, (asset_id.to_owned(), Amount::ZERO));
        Ok(())
    }

    fn funded(&self, account: &AccountRef, now: Instant) -> Balance {
        Balance {
            account: account.clone(),
            amount: Some(self.book.amount(account)),
            as_of: Some(now),
            unavailable: false,
            label: label(),
        }
    }

    pub fn record(&self, user_id: &str) -> Record {
        Record {
            accounts: self
                .book
                .accounts()
                .iter()
                .filter(|(a, _)| a.user_id == user_id)
                .cloned()
                .collect(),
            moves: self.book.person(user_id).to_vec(),
        }
    }

    pub fn balances(&mut self, user_id: &str, now: Instant) -> Vec<Balance> {
        let accounts: Vec<AccountRef> = self
            .book
            .accounts()
            .iter()
            .filter(|(a, _)| a.user_id == user_id)
            .map(|(a, _)| a.clone())
            .collect();
        accounts.iter().map(|a| self.report(a, now)).collect()
    }
}

impl TestPartner {
    pub fn new() -> Result<TestPartner, String> {
        let uuid = service_kit::approvals::random_uuid()?;
        let boot: String = uuid
            .chars()
            .filter(char::is_ascii_hexdigit)
            .take(12)
            .collect();
        Ok(TestPartner {
            state: Mutex::new(State::new(boot)),
            day: None,
        })
    }

    pub(crate) fn with_day(self, there: Box<dyn day::SharedDay>) -> TestPartner {
        TestPartner {
            day: Some(day::Day::new(there)),
            ..self
        }
    }

    /// Asks svc-money before money leaves Spending.
    pub fn asking(self, money: day::MoneyHttp) -> TestPartner {
        self.with_day(Box::new(money))
    }

    /// Keeps the book there and begins with what it holds. Until it could be read the partner is down.
    pub fn with_journal(self, journal: Box<dyn Journal>) -> TestPartner {
        let mut state = self.lock();
        state.book.journal = Some(journal);
        state.book.behind = true;
        drop(state);
        self
    }

    pub fn with_send_fee(self, fee: Amount) -> TestPartner {
        self.lock().send_fee = fee;
        self
    }

    pub fn for_setting(
        setting: &str,
        app_env: Option<&str>,
        node_env: Option<&str>,
    ) -> Result<Option<TestPartner>, String> {
        if setting != "test" {
            return Ok(None);
        }
        if !matches!(app_env, Some("dev" | "test")) || node_env == Some("production") {
            return Err(REFUSED_OUTSIDE_DEV_TEST.to_owned());
        }
        TestPartner::new().map(Some)
    }

    pub(crate) fn refresh(&self) -> Result<(), Refusal> {
        let mut state = self.lock();
        state.book.behind = true;
        state.catch_up();
        state.sure()
    }

    pub fn lock(&self) -> MutexGuard<'_, State> {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.catch_up();
        state
    }

    pub fn switches(&self, user_id: &str) -> Switches {
        self.lock().board.get(user_id)
    }
}

pub fn money_held_by(partner: Option<&TestPartner>, user_id: &str) -> &'static str {
    if partner.is_some_and(|p| p.lock().holds_money_for(user_id)) {
        "partner"
    } else {
        "none"
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn the_test_partner_is_refused_outside_an_explicit_dev_or_test_process() {
        assert!(
            TestPartner::for_setting("off", None, None)
                .unwrap()
                .is_none()
        );
        assert!(
            TestPartner::for_setting("test", Some("dev"), None)
                .unwrap()
                .is_some()
        );
        assert!(
            TestPartner::for_setting("test", Some("test"), Some("test"))
                .unwrap()
                .is_some()
        );
        assert_eq!(
            TestPartner::for_setting("test", Some("prod"), None)
                .err()
                .as_deref(),
            Some(REFUSED_OUTSIDE_DEV_TEST)
        );
        assert!(TestPartner::for_setting("test", None, None).is_err());
        assert!(TestPartner::for_setting("test", Some("dev"), Some("production")).is_err());
    }

    #[test]
    fn a_send_out_moves_the_amount_and_the_fee_once_per_key_and_nothing_when_refused() {
        let amt = |s: &str| parse_amount(s).unwrap();
        let t = Instant(1_700_000_000_000);
        let p = TestPartner::new().unwrap();
        let mut s = p.lock();
        s.fund(
            "ada",
            &Funding {
                fund_id: "f-100".to_owned(),
                asset_id: "USDT".to_owned(),
                amount: amt("100"),
            },
            t,
        )
        .unwrap();
        let main = AccountRef::main("ada", "USDT");
        assert_eq!(s.send_out_fee("ada"), Some(amt(SEND_OUT_FEE)));
        let to = SentTo {
            network_id: "base".to_owned(),
            address: "0x00000000000000000000000000000000000000aa".to_owned(),
        };
        let req = |key: &str, amount: &str| SendOutRequest {
            key: key.to_owned(),
            from: main.clone(),
            amount: amt(amount),
            fee: amt("1"),
            sent_to: to.clone(),
        };

        let over = s
            .send_out(&req("bank.partner-send:ada:r0", "100"), t)
            .unwrap_err();
        assert!(format!("{over:?}").contains("bank.partner_insufficient_funds"));
        assert_eq!(s.book.amount(&main), amt("100"));
        assert!(s.book.by_key("bank.partner-send:ada:r0").is_none());

        let m = s
            .send_out(&req("bank.partner-send:ada:r1", "25"), t)
            .unwrap();
        assert_eq!(
            (m.to.clone(), m.amount),
            (payouts_account("USDT"), amt("25"))
        );
        assert_eq!(m.sent_to.as_ref(), Some(&to));
        let fee = s
            .book
            .by_key("bank.partner-send:ada:r1:fee")
            .unwrap()
            .clone();
        assert_eq!(
            (fee.to.clone(), fee.amount, fee.sent_to.clone()),
            (fees_account("USDT"), amt("1"), None)
        );
        assert_eq!(s.book.amount(&main), amt("74"));
        assert_eq!(s.book.amount(&payouts_account("USDT")), amt("25"));
        assert_eq!(s.book.amount(&fees_account("USDT")), amt("1"));

        assert_eq!(
            s.send_out(&req("bank.partner-send:ada:r1", "25"), t)
                .unwrap(),
            m
        );
        assert_eq!(s.book.amount(&main), amt("74"));
        let other = s
            .send_out(&req("bank.partner-send:ada:r1", "24"), t)
            .unwrap_err();
        assert!(format!("{other:?}").contains("bank.partner_move_conflict"));
        assert_eq!(s.book.amount(&main), amt("74"));

        let mut sw = s.board.get("ada");
        "lost".clone_into(&mut sw.next_reply);
        s.board.set("ada", sw);
        let lost = s
            .send_out(&req("bank.partner-send:ada:r2", "10"), t)
            .unwrap_err();
        assert!(format!("{lost:?}").contains("bank.partner_reply_lost"));
        assert_eq!(s.book.amount(&main), amt("63"));
        let again = s
            .send_out(&req("bank.partner-send:ada:r2", "10"), t)
            .unwrap();
        assert_eq!(again.amount, amt("10"));
        assert_eq!(s.book.amount(&main), amt("63"));

        let mut sw = s.board.get("ada");
        sw.down = true;
        "unknown".clone_into(&mut sw.fee);
        s.board.set("ada", sw);
        let down = s
            .send_out(&req("bank.partner-send:ada:r3", "1"), t)
            .unwrap_err();
        assert!(format!("{down:?}").contains("bank.partner_unavailable"));
        assert_eq!(s.book.amount(&main), amt("63"));
        assert_eq!(s.send_out_fee("ada"), None);
    }

    #[test]
    fn a_payment_is_refused_with_the_rail_off_and_one_whose_reply_was_lost_is_made_once_though_the_rail_pauses()
     {
        let amt = |s: &str| parse_amount(s).unwrap();
        let t = Instant(1_700_000_000_000);
        let p = TestPartner::new().unwrap();
        let mut s = p.lock();
        s.fund(
            "ada",
            &Funding {
                fund_id: "f-100".to_owned(),
                asset_id: "EUR".to_owned(),
                amount: amt("100"),
            },
            t,
        )
        .unwrap();
        let main = AccountRef::main("ada", "EUR");
        let req = |key: &str, amount: &str| PaymentRequest {
            key: key.to_owned(),
            from: main.clone(),
            method: "ach".to_owned(),
            recipient: ("TEST Water".to_owned(), "1".to_owned(), "2".to_owned()),
            amount: amt(amount),
        };
        let switch = |s: &mut State, rail: &str, reply: &str| {
            let mut sw = s.board.get("ada");
            rail.clone_into(&mut sw.bank_rail);
            reply.clone_into(&mut sw.next_reply);
            s.board.set("ada", sw);
        };

        switch(&mut s, "none", "answered");
        let off = s.pay(&req("pay:r0", "10"), t).unwrap_err();
        assert!(format!("{off:?}").contains("rail.bank"));
        assert_eq!(s.book.amount(&main), amt("100"));

        switch(&mut s, "test", "lost");
        let lost = s.pay(&req("pay:r1", "10"), t).unwrap_err();
        assert!(format!("{lost:?}").contains("bank.partner_reply_lost"));
        assert_eq!(s.book.amount(&main), amt("90"));

        switch(&mut s, "none", "answered");
        let again = s.pay(&req("pay:r1", "10"), t).unwrap();
        assert_eq!((again.state, again.amount), ("pending", amt("10")));
        assert_eq!(s.pay(&req("pay:r1", "10"), t).unwrap(), again);
        let other = s.pay(&req("pay:r1", "11"), t).unwrap_err();
        assert!(format!("{other:?}").contains("bank.partner_move_conflict"));
        assert_eq!(s.book.amount(&main), amt("90"));
    }

    #[test]
    fn a_card_step_is_one_partner_move_once_per_key_read_on_the_card_never_as_a_bank_move() {
        let amt = |s: &str| parse_amount(s).unwrap();
        let t = Instant(1_700_000_000_000);
        let p = TestPartner::new().unwrap();
        let mut s = p.lock();
        assert_eq!(s.card_available("ada", "USDC", t), None);
        s.fund(
            "ada",
            &Funding {
                fund_id: "f-400".to_owned(),
                asset_id: "USDC".to_owned(),
                amount: amt("400"),
            },
            t,
        )
        .unwrap();
        assert_eq!(s.card_available("ada", "USDC", t), Some(amt("400")));
        let steps = [
            ("card.partner.hold:a", CardStep::Hold, "20", "380"),
            ("card.partner.hold:a", CardStep::Hold, "20", "380"),
            ("card.partner.capture:a", CardStep::Capture, "20", "380"),
            ("card.partner.capture:a", CardStep::Capture, "20", "380"),
            ("card.partner.hold:b", CardStep::Hold, "0", "380"),
            ("card.partner.hold:c", CardStep::Hold, "10", "370"),
            ("card.partner.release:c", CardStep::Release, "10", "380"),
            ("card.partner.release:c", CardStep::Release, "10", "380"),
        ];
        for (key, step, amount, main) in steps {
            s.card_move(key, step, "ada", "USDC", amt(amount), t)
                .unwrap();
            assert_eq!(s.card_available("ada", "USDC", t), Some(amt(main)), "{key}");
        }
        assert_eq!(s.book.amount(&card_holds_account("USDC")), Amount::ZERO);
        assert_eq!(s.book.amount(&card_network_account("USDC")), amt("20"));
        let hold = s.book.by_key("card.partner.hold:a").unwrap();
        assert_eq!(
            (hold.from.clone(), hold.to.clone(), hold.amount),
            (
                AccountRef::main("ada", "USDC"),
                card_holds_account("USDC"),
                amt("20")
            )
        );
        assert!(s.book.by_key("card.partner.hold:b").is_none());
        let q = MovesQuery {
            limit: 50,
            before: None,
            asset_id: None,
            pay_ins: false,
        };
        assert_eq!(s.moves("ada", &q), Vec::<Move>::new());
        // The purchase that was collected left. The one that was released didn't.
        assert_eq!(s.limits("ada", "USDC", t).unwrap().used_today, amt("20"));
        let record = s.record("ada");
        assert_eq!(
            record.accounts,
            vec![(AccountRef::main("ada", "USDC"), amt("380"))]
        );
        assert_eq!(
            record
                .moves
                .iter()
                .filter(|m| m.key.starts_with("card.partner."))
                .count(),
            3
        );
    }
}
