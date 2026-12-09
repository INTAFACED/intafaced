//! The price-trigger book (`order/order-book.ts`): resting orders and the keeper's attempt log, kept beside the process
//! (`dex.orders.json`, `dex.order_attempts.json`) in the TypeScript's format, byte for byte. The directory holds orders
//! and attempts, never a balance.
//!
//! The TypeScript rewrites and fsyncs the whole order file on every change, so an order costs more as the book grows.
//! Here a change writes the changed row, as it is stored, as the next line of `dex.orders.journal` and syncs it before
//! the call answers: as durable, and the same cost at any size. The journal is filled with zeros ahead of the lines and
//! synced when it is made, so a line lands in place and its sync moves only that data, never the file's size (as
//! Postgres fills its WAL segments with zeros). Its lines end at the first zero byte. Opening the book replays the
//! journal over `dex.orders.json`, folds it in and makes a fresh zero-filled journal. The journal is also folded in whenever it outgrows the order file, and at a clean shutdown (`compact`), so the
//! order file is then exactly what the TypeScript would have written and the TypeScript service can read it. Until a
//! fold, the order file lags the journal: a process that reads only `dex.orders.json` must not run on this directory
//! while the journal holds lines.
//!
//! One lock holds the whole book, as the TypeScript's one thread does: a write and its file land before the next call
//! reads. Each row's stored JSON is kept beside it, so a fold joins the rows rather than formatting every one again.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write as _;
use std::os::unix::fs::FileExt as _;
use std::path::{Path, PathBuf};

use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use sha2::{Digest, Sha256};

pub const RESTING_ORDER_COPY: &str = "Your resting order is held by the platform keeper and is not visible on chain until it fills. The vault funds are on chain.";
pub const RATE_COPY: &str = "not a guaranteed fixed rate";
/// The attempts kept per order.
pub const ATTEMPT_TAIL: usize = 50;

const STATES: [&str; 4] = ["open", "executing", "filled", "expired"];

fn fmt(n: i128) -> String {
    format_amount(Amount::from_scaled(n))
}

/// `priceOrderHash`: sha256 of the canonical JSON array, `0x` hex.
#[expect(
    clippy::too_many_arguments,
    reason = "the hash's own nine parts, named"
)]
pub fn price_order_hash(
    variant: &str,
    maker: &str,
    token_in: &str,
    token_out: &str,
    amount_in: i128,
    trigger_price: i128,
    min_out: i128,
    expiry: &str,
    slippage_bps: i64,
) -> String {
    let canonical = Json::Array(vec![
        Json::str("dex.order.price.v1"),
        Json::str(variant),
        Json::str(maker),
        Json::str(token_in),
        Json::str(token_out),
        Json::str(fmt(amount_in)),
        Json::str(fmt(trigger_price)),
        Json::str(fmt(min_out)),
        Json::str(expiry),
        Json::str(slippage_bps.to_string()),
    ])
    .compact();
    let digest = Sha256::digest(canonical.as_bytes());
    let mut out = String::with_capacity(66);
    out.push_str("0x");
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// `fillKey`.
pub fn fill_key(order_hash: &str, round: i64) -> String {
    format!("dex.order.fill:{order_hash}:{round}")
}

/// `poolKey`.
pub fn pool_key(token_in: &str, token_out: &str) -> String {
    format!("{token_in}:{token_out}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Executing {
    pub round: i64,
    pub key: String,
    pub take: i128,
    pub floor: i128,
    pub quoted_out: i128,
    pub tx_hash: Option<String>,
    pub uncertain: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fill {
    pub round: i64,
    pub key: String,
    pub amount_in: i128,
    pub amount_out: i128,
    pub min_out: i128,
    pub tx_hash: String,
}

/// One resting order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub order_hash: String,
    pub principal_user_id: String,
    /// In the order each was added (a JavaScript `Set`).
    pub readers: Vec<String>,
    pub variant: String,
    pub maker: String,
    pub token_in: String,
    pub token_out: String,
    pub amount_in: i128,
    pub remaining: i128,
    pub trigger_price: i128,
    pub min_out: i128,
    pub expiry: String,
    pub slippage_bps: i64,
    pub signature: String,
    pub state: &'static str,
    pub next_round: i64,
    pub fills: Vec<Fill>,
    pub executing: Option<Executing>,
}

/// `NewTriggerOrder`.
pub struct NewOrder {
    pub order_hash: String,
    pub principal_user_id: String,
    pub variant: String,
    pub maker: String,
    pub token_in: String,
    pub token_out: String,
    pub amount_in: i128,
    pub trigger_price: i128,
    pub min_out: i128,
    pub expiry: String,
    pub slippage_bps: i64,
    pub signature: String,
}

/// `AttemptView`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
    pub key: String,
    pub order_hash: String,
    pub tick: String,
    pub reason: String,
    pub at: String,
}

impl Attempt {
    pub fn json(&self) -> Json {
        Json::obj([
            ("key", Json::str(self.key.clone())),
            ("orderHash", Json::str(self.order_hash.clone())),
            ("tick", Json::str(self.tick.clone())),
            ("reason", Json::str(self.reason.clone())),
            ("at", Json::str(self.at.clone())),
        ])
    }
}

fn fill_json(f: &Fill) -> Json {
    Json::obj([
        ("round", Json::int(f.round)),
        ("key", Json::str(f.key.clone())),
        ("amountIn", Json::str(fmt(f.amount_in))),
        ("amountOut", Json::str(fmt(f.amount_out))),
        ("minOut", Json::str(fmt(f.min_out))),
        ("txHash", Json::str(f.tx_hash.clone())),
    ])
}

/// `sheet(minOut)`.
pub fn sheet(min_out: i128) -> Json {
    Json::obj([
        ("rate", Json::str(RATE_COPY)),
        ("minOut", Json::str(fmt(min_out))),
        ("resting", Json::str(RESTING_ORDER_COPY)),
    ])
}

/// `viewOf(row)`: the order as its maker reads it. Fields in `orderViewSchema`'s order.
pub fn view(row: &Row) -> Vec<(String, Json)> {
    let pending = row.executing.as_ref().map_or(Json::Null, |e| {
        Json::obj([
            ("round", Json::int(e.round)),
            ("key", Json::str(e.key.clone())),
            ("txHash", e.tx_hash.clone().map_or(Json::Null, Json::str)),
        ])
    });
    vec![
        ("orderHash".to_owned(), Json::str(row.order_hash.clone())),
        ("state".to_owned(), Json::str(row.state)),
        ("variant".to_owned(), Json::str(row.variant.clone())),
        ("maker".to_owned(), Json::str(row.maker.clone())),
        ("tokenIn".to_owned(), Json::str(row.token_in.clone())),
        ("tokenOut".to_owned(), Json::str(row.token_out.clone())),
        ("amountIn".to_owned(), Json::str(fmt(row.amount_in))),
        ("remaining".to_owned(), Json::str(fmt(row.remaining))),
        ("triggerPrice".to_owned(), Json::str(fmt(row.trigger_price))),
        ("minOut".to_owned(), Json::str(fmt(row.min_out))),
        ("expiry".to_owned(), Json::str(row.expiry.clone())),
        ("slippageBps".to_owned(), Json::int(row.slippage_bps)),
        ("version".to_owned(), Json::int(1)),
        (
            "fills".to_owned(),
            Json::Array(row.fills.iter().map(fill_json).collect()),
        ),
        ("pendingFill".to_owned(), pending),
        ("sheet".to_owned(), sheet(row.min_out)),
    ]
}

/// `storeOrder(row)`, as `JSON.stringify` writes it.
fn stored(row: &Row) -> String {
    let executing = row.executing.as_ref().map_or(Json::Null, |e| {
        Json::obj([
            ("round", Json::int(e.round)),
            ("key", Json::str(e.key.clone())),
            ("take", Json::str(fmt(e.take))),
            ("floor", Json::str(fmt(e.floor))),
            ("quotedOut", Json::str(fmt(e.quoted_out))),
            ("txHash", e.tx_hash.clone().map_or(Json::Null, Json::str)),
            ("uncertain", Json::Bool(e.uncertain)),
        ])
    });
    Json::obj([
        ("orderHash", Json::str(row.order_hash.clone())),
        ("principalUserId", Json::str(row.principal_user_id.clone())),
        (
            "readers",
            Json::Array(row.readers.iter().map(Json::str).collect()),
        ),
        ("variant", Json::str(row.variant.clone())),
        ("maker", Json::str(row.maker.clone())),
        ("tokenIn", Json::str(row.token_in.clone())),
        ("tokenOut", Json::str(row.token_out.clone())),
        ("amountIn", Json::str(fmt(row.amount_in))),
        ("remaining", Json::str(fmt(row.remaining))),
        ("triggerPrice", Json::str(fmt(row.trigger_price))),
        ("minOut", Json::str(fmt(row.min_out))),
        ("expiry", Json::str(row.expiry.clone())),
        ("slippageBps", Json::int(row.slippage_bps)),
        ("signature", Json::str(row.signature.clone())),
        ("state", Json::str(row.state)),
        ("nextRound", Json::int(row.next_round)),
        (
            "fills",
            Json::Array(row.fills.iter().map(fill_json).collect()),
        ),
        ("executing", executing),
    ])
    .compact()
}

/// Write, fsync, rename: `atomicWrite`.
pub fn atomic_write(path: &Path, body: &str) -> Result<(), String> {
    let tmp = PathBuf::from(format!("{}.{}.tmp", path.display(), std::process::id()));
    let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// The journal is folded in once it is larger than the order file and than this.
const FOLD_AT_LEAST: u64 = 64 * 1024;
/// The zeros the journal is made with and grown by, ahead of its lines.
const JOURNAL_ZEROS: u64 = 1024 * 1024;

/// The book: rows in the order they were added, each with its stored JSON.
pub struct Book {
    orders_path: PathBuf,
    journal_path: PathBuf,
    /// Open for writing in place; `None` until the book is opened.
    journal: Option<fs::File>,
    /// The bytes of lines in the journal: where the next line goes.
    journal_bytes: u64,
    /// The journal file's length, zeros past `journal_bytes`.
    journal_len: u64,
    orders_bytes: u64,
    attempts_path: PathBuf,
    rows: Vec<(Row, String)>,
    by_hash: HashMap<String, usize>,
    attempts: BTreeMap<u64, Attempt>,
    attempt_seq: HashMap<String, u64>,
    by_order: HashMap<String, Vec<u64>>,
    next_seq: u64,
    tick_running: bool,
    attempts_dirty: bool,
}

fn bad(what: &str) -> String {
    format!("dex.orders {what}")
}

fn money(v: Option<&Json>, label: &str) -> Result<i128, String> {
    match v {
        Some(Json::String(s)) if !s.trim().is_empty() => parse_amount(s).map(Amount::scaled),
        _ => Err(bad(&format!("{label} is missing"))),
    }
}

fn int(v: Option<&Json>, label: &str) -> Result<i64, String> {
    match v {
        #[expect(clippy::cast_possible_truncation, reason = "a safe integer, checked")]
        Some(Json::Number(n)) if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 => {
            Ok(*n as i64)
        }
        _ => Err(bad(&format!("{label} is unreadable"))),
    }
}

fn text(v: Option<&Json>) -> String {
    match v {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    }
}

fn load_executing(v: Option<&Json>) -> Result<Option<Executing>, String> {
    let r = match v {
        None | Some(Json::Null) => return Ok(None),
        Some(r @ Json::Object(_)) => r,
        Some(_) => return Err(bad("executing is unreadable")),
    };
    let tx_hash = match r.get("txHash") {
        Some(Json::Null) => None,
        Some(Json::String(s)) => Some(s.clone()),
        _ => return Err(bad("tx hash is unreadable")),
    };
    let Some(Json::Bool(uncertain)) = r.get("uncertain") else {
        return Err(bad("executing flag is unreadable"));
    };
    let key = match r.get("key") {
        Some(Json::String(s)) if !s.trim().is_empty() => s.clone(),
        _ => return Err(bad("fill key is missing")),
    };
    Ok(Some(Executing {
        round: int(r.get("round"), "round")?,
        key,
        take: money(r.get("take"), "take")?,
        floor: money(r.get("floor"), "floor")?,
        quoted_out: money(r.get("quotedOut"), "quotedOut")?,
        tx_hash,
        uncertain: *uncertain,
    }))
}

fn load_order(r: &Json) -> Result<Row, String> {
    let Json::Object(fields) = r else {
        return Err(bad("row is unreadable"));
    };
    if fields.iter().any(|(k, _)| k == "balance") {
        return Err(bad("must not store a balance"));
    }
    let principal = text(r.get("principalUserId"));
    if principal.trim().is_empty() {
        return Err(bad("principal is missing"));
    }
    let Some(Json::Array(raw_readers)) = r.get("readers") else {
        return Err(bad("readers are missing"));
    };
    let mut readers: Vec<String> = Vec::new();
    for reader in raw_readers {
        match reader {
            Json::String(s) if !s.trim().is_empty() => {
                if !readers.contains(s) {
                    readers.push(s.clone());
                }
            }
            _ => return Err(bad("reader is blank")),
        }
    }
    if !readers.contains(&principal) {
        readers.push(principal.clone());
    }
    let Some(Json::Array(raw_fills)) = r.get("fills") else {
        return Err(bad("fills are missing"));
    };
    let mut fills = Vec::new();
    for f in raw_fills {
        let (Some(Json::String(key)), Some(Json::String(tx))) = (f.get("key"), f.get("txHash"))
        else {
            return Err(bad("fill is unreadable"));
        };
        fills.push(Fill {
            round: int(f.get("round"), "fill round")?,
            key: key.clone(),
            amount_in: money(f.get("amountIn"), "fill amountIn")?,
            amount_out: money(f.get("amountOut"), "fill amountOut")?,
            min_out: money(f.get("minOut"), "fill minOut")?,
            tx_hash: tx.clone(),
        });
    }
    let order_hash = text(r.get("orderHash"));
    if order_hash.trim().is_empty() {
        return Err(bad("hash is missing"));
    }
    let variant = match r.get("variant") {
        Some(Json::String(s)) if super::math::VARIANTS.contains(&s.as_str()) => s.clone(),
        _ => return Err(bad("variant is unreadable")),
    };
    let state = match r.get("state") {
        Some(Json::String(s)) => STATES
            .iter()
            .find(|x| **x == s.as_str())
            .copied()
            .ok_or_else(|| bad("state is unreadable"))?,
        _ => return Err(bad("state is unreadable")),
    };
    Ok(Row {
        order_hash,
        principal_user_id: principal,
        readers,
        variant,
        maker: text(r.get("maker")),
        token_in: text(r.get("tokenIn")),
        token_out: text(r.get("tokenOut")),
        amount_in: money(r.get("amountIn"), "amountIn")?,
        remaining: money(r.get("remaining"), "remaining")?,
        trigger_price: money(r.get("triggerPrice"), "triggerPrice")?,
        min_out: money(r.get("minOut"), "minOut")?,
        expiry: text(r.get("expiry")),
        slippage_bps: int(r.get("slippageBps"), "slippageBps")?,
        signature: text(r.get("signature")),
        state,
        next_round: int(r.get("nextRound"), "nextRound")?,
        fills,
        executing: load_executing(r.get("executing"))?,
    })
}

impl Book {
    /// Opens the book in `dir`, reading what an earlier process (TypeScript or Rust) left there.
    pub fn open(dir: &Path) -> Result<Book, String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let mut book = Book {
            orders_path: dir.join("dex.orders.json"),
            journal_path: dir.join("dex.orders.journal"),
            journal: None,
            journal_bytes: 0,
            journal_len: 0,
            orders_bytes: 0,
            attempts_path: dir.join("dex.order_attempts.json"),
            rows: Vec::new(),
            by_hash: HashMap::new(),
            attempts: BTreeMap::new(),
            attempt_seq: HashMap::new(),
            by_order: HashMap::new(),
            next_seq: 0,
            tick_running: false,
            attempts_dirty: false,
        };
        book.load()?;
        if book.replay()? {
            book.write_orders()?;
        }
        // Whatever the old journal held is in the order file now: a fresh one, made whole before any line lands in it.
        book.fresh_journal()?;
        Ok(book)
    }

    /// Replays the journal's complete lines over the rows read from the order file: a known hash is replaced where it
    /// stands, a new one is added. The lines end at the first zero byte; a last line with no newline was never
    /// acknowledged (its sync had not returned) and is dropped, as is anything past it. `true` when any line was read.
    fn replay(&mut self) -> Result<bool, String> {
        if !self.journal_path.exists() {
            return Ok(false);
        }
        let bytes = fs::read(&self.journal_path).map_err(|e| e.to_string())?;
        let written = bytes
            .iter()
            .position(|&b| b == 0)
            .map_or(bytes.as_slice(), |end| bytes.get(..end).unwrap_or_default());
        let complete = written
            .iter()
            .rposition(|&b| b == b'\n')
            .map_or(&[][..], |end| written.get(..end).unwrap_or_default());
        let complete = std::str::from_utf8(complete)
            .map_err(|_| "dex.orders.journal is unreadable: not UTF-8".to_owned())?;
        let mut any = false;
        for line in complete.split('\n').filter(|l| !l.is_empty()) {
            let parsed = json::parse(line)
                .map_err(|e| format!("dex.orders.journal is unreadable: {}", e.message))?;
            let row = load_order(&parsed)?;
            match self.by_hash.get(&row.order_hash) {
                Some(&i) => {
                    if let Some(slot) = self.rows.get_mut(i) {
                        *slot = (row.clone(), stored(&row));
                    }
                }
                None => self.push(row),
            }
            any = true;
        }
        Ok(any)
    }

    /// The book's directory synced: a renamed order file or a new journal is then kept through a crash.
    fn sync_dir(&self) -> Result<(), String> {
        let dir = self.journal_path.parent().unwrap_or_else(|| Path::new("."));
        fs::File::open(dir)
            .and_then(|d| d.sync_all())
            .map_err(|e| e.to_string())
    }

    /// Replaces the journal with an empty one of `JOURNAL_ZEROS` zeros, synced, file and directory entry, once the order
    /// file's rename is kept. Emptying is one step (truncate), so a crash part way leaves no old line behind to replay
    /// over a newer order file.
    fn fresh_journal(&mut self) -> Result<(), String> {
        self.sync_dir()?;
        let f = fs::OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(true)
            .open(&self.journal_path)
            .map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        self.journal_bytes = 0;
        self.journal_len = 0;
        self.journal = Some(f);
        self.grow_journal()?;
        self.sync_dir()
    }

    /// Adds `JOURNAL_ZEROS` zeros at the journal's end and syncs them with its new length.
    fn grow_journal(&mut self) -> Result<(), String> {
        let Some(journal) = self.journal.as_ref() else {
            return Err("dex.orders.journal is not open".to_owned());
        };
        // Written from one static block, so growing the journal holds no megabyte of zeros in memory.
        static ZEROS: [u8; 64 * 1024] = [0; 64 * 1024];
        let mut at = self.journal_len;
        while at < self.journal_len.saturating_add(JOURNAL_ZEROS) {
            journal
                .write_all_at(&ZEROS, at)
                .map_err(|e| e.to_string())?;
            at = at.saturating_add(ZEROS.len() as u64);
        }
        journal.sync_all().map_err(|e| e.to_string())?;
        self.journal_len = self.journal_len.saturating_add(JOURNAL_ZEROS);
        Ok(())
    }

    /// At a clean shutdown: folds a journal that holds lines into the order file, so it is the TypeScript's again, and
    /// leaves the journal empty.
    pub fn close(&mut self) -> Result<(), String> {
        if self.journal_bytes > 0 {
            self.write_orders()?;
        }
        self.journal = None;
        if self.journal_path.exists() {
            self.sync_dir()?;
            fs::OpenOptions::new()
                .write(true)
                .truncate(true)
                .open(&self.journal_path)
                .and_then(|f| f.sync_all())
                .map_err(|e| e.to_string())?;
        }
        self.journal_bytes = 0;
        self.journal_len = 0;
        Ok(())
    }

    /// Folds the journal into the order file: writes every row as the TypeScript does, then starts a fresh journal. A
    /// crash between the two replays the same rows over the same file, which changes nothing.
    pub fn compact(&mut self) -> Result<(), String> {
        self.write_orders()?;
        self.fresh_journal()
    }

    fn load(&mut self) -> Result<(), String> {
        if self.orders_path.exists() {
            let text = fs::read_to_string(&self.orders_path).map_err(|e| e.to_string())?;
            self.orders_bytes = u64::try_from(text.len()).unwrap_or(u64::MAX);
            let parsed = json::parse(&text).map_err(|e| e.message)?;
            let Some(Json::Array(orders)) = parsed.get("orders") else {
                return Err("dex.orders is unreadable".to_owned());
            };
            for item in orders {
                let row = load_order(item)?;
                if self.by_hash.contains_key(&row.order_hash) {
                    return Err("dex.orders has a duplicate hash".to_owned());
                }
                self.push(row);
            }
        }
        if !self.attempts_path.exists() {
            return Ok(());
        }
        let text = fs::read_to_string(&self.attempts_path).map_err(|e| e.to_string())?;
        let parsed = json::parse(&text).map_err(|e| e.message)?;
        let Some(Json::Array(items)) = parsed.get("attempts") else {
            return Err("dex.order_attempts is unreadable".to_owned());
        };
        for item in items {
            let s = |k: &str| match item.get(k) {
                Some(Json::String(v)) => Some(v.clone()),
                _ => None,
            };
            let (Some(key), Some(order_hash), Some(tick), Some(reason), Some(at)) =
                (s("key"), s("orderHash"), s("tick"), s("reason"), s("at"))
            else {
                return Err("dex.order_attempts row is unreadable".to_owned());
            };
            if self.attempt_seq.contains_key(&key) {
                continue;
            }
            self.keep_attempt(Attempt {
                key,
                order_hash,
                tick,
                reason,
                at,
            });
        }
        Ok(())
    }

    fn push(&mut self, row: Row) {
        let s = stored(&row);
        self.by_hash.insert(row.order_hash.clone(), self.rows.len());
        self.rows.push((row, s));
    }

    pub fn len(&self) -> usize {
        self.rows.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    pub fn ids(&self) -> Vec<String> {
        self.rows
            .iter()
            .map(|(r, _)| r.order_hash.clone())
            .collect()
    }

    /// `countByMaker`. An ASCII maker (an address) is compared without lowering a copy of it, which is the same answer.
    pub fn count_by_maker(&self, maker: &str) -> usize {
        let m = maker.to_lowercase();
        self.rows
            .iter()
            .filter(|(r, _)| {
                if r.maker.is_ascii() {
                    r.maker.eq_ignore_ascii_case(&m)
                } else {
                    r.maker.to_lowercase() == m
                }
            })
            .count()
    }

    pub fn live(&self, hash: &str) -> Option<&Row> {
        self.by_hash
            .get(hash)
            .and_then(|i| self.rows.get(*i))
            .map(|(r, _)| r)
    }

    pub fn has(&self, hash: &str) -> bool {
        self.by_hash.contains_key(hash)
    }

    /// `allows`: whether this principal may read the order.
    pub fn allows(&self, hash: &str, principal: &str) -> bool {
        self.live(hash)
            .is_some_and(|r| r.readers.iter().any(|x| x == principal))
    }

    /// Changes one row, re-forms its stored JSON and writes the book.
    fn change(&mut self, hash: &str, f: impl FnOnce(&mut Row) -> bool) -> Result<bool, String> {
        let Some(&i) = self.by_hash.get(hash) else {
            return Ok(false);
        };
        let Some((row, s)) = self.rows.get_mut(i) else {
            return Ok(false);
        };
        if !f(row) {
            return Ok(false);
        }
        *s = stored(row);
        self.persist(i)?;
        Ok(true)
    }

    /// `grant`: a second principal who placed the same order may read it.
    pub fn grant(&mut self, hash: &str, principal: &str) -> Result<(), String> {
        self.change(hash, |r| {
            if r.readers.iter().any(|x| x == principal) {
                return false;
            }
            r.readers.push(principal.to_owned());
            true
        })
        .map(|_| ())
    }

    /// `insert`: the new order's view, or the existing one's.
    pub fn insert(&mut self, o: NewOrder) -> Result<Vec<(String, Json)>, String> {
        if let Some(existing) = self.live(&o.order_hash) {
            return Ok(view(existing));
        }
        let row = Row {
            order_hash: o.order_hash,
            principal_user_id: o.principal_user_id.clone(),
            readers: vec![o.principal_user_id],
            variant: o.variant,
            maker: o.maker,
            token_in: o.token_in,
            token_out: o.token_out,
            amount_in: o.amount_in,
            remaining: o.amount_in,
            trigger_price: o.trigger_price,
            min_out: o.min_out,
            expiry: o.expiry,
            slippage_bps: o.slippage_bps,
            signature: o.signature,
            state: "open",
            next_round: 1,
            fills: Vec::new(),
            executing: None,
        };
        let v = view(&row);
        self.push(row);
        self.persist(self.rows.len().saturating_sub(1))?;
        Ok(v)
    }

    /// `reserved(pair)`: what executing fills already take from a pool.
    pub fn reserved(&self, pair: &str) -> i128 {
        self.rows
            .iter()
            .filter(|(r, _)| r.state == "executing" && pool_key(&r.token_in, &r.token_out) == pair)
            .filter_map(|(r, _)| r.executing.as_ref().map(|e| e.take))
            .sum()
    }

    pub fn attempts(&self, hash: &str) -> Vec<Attempt> {
        self.by_order
            .get(hash)
            .map(|seqs| {
                seqs.iter()
                    .filter_map(|s| self.attempts.get(s).cloned())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn keep_attempt(&mut self, a: Attempt) {
        let seq = self.next_seq;
        self.next_seq += 1;
        self.attempt_seq.insert(a.key.clone(), seq);
        let list = self.by_order.entry(a.order_hash.clone()).or_default();
        list.push(seq);
        let mut dropped = Vec::new();
        while list.len() > ATTEMPT_TAIL {
            dropped.push(list.remove(0));
        }
        self.attempts.insert(seq, a);
        for d in dropped {
            if let Some(old) = self.attempts.remove(&d) {
                self.attempt_seq.remove(&old.key);
            }
        }
    }

    /// `addAttempt`: one row per order per tick and reason, and only when the reason changed.
    pub fn add_attempt(
        &mut self,
        hash: &str,
        tick: &str,
        reason: &str,
        at: &str,
    ) -> Result<(), String> {
        let key = format!("dex.order.attempt:{hash}:{tick}:{reason}");
        if self.attempt_seq.contains_key(&key) {
            return Ok(());
        }
        let last = self
            .by_order
            .get(hash)
            .and_then(|l| l.last())
            .and_then(|s| self.attempts.get(s))
            .map(|a| a.reason.clone());
        if last.as_deref() == Some(reason) {
            return Ok(());
        }
        self.keep_attempt(Attempt {
            key,
            order_hash: hash.to_owned(),
            tick: tick.to_owned(),
            reason: reason.to_owned(),
            at: at.to_owned(),
        });
        if self.tick_running {
            self.attempts_dirty = true;
            Ok(())
        } else {
            self.persist_attempts()
        }
    }

    pub fn begin_tick(&mut self) -> bool {
        if self.tick_running {
            return false;
        }
        self.tick_running = true;
        true
    }

    pub fn end_tick(&mut self) -> Result<(), String> {
        self.tick_running = false;
        if self.attempts_dirty {
            self.persist_attempts()
        } else {
            Ok(())
        }
    }

    pub fn tick_open(&self) -> bool {
        self.tick_running
    }

    /// `markExpired`.
    pub fn mark_expired(&mut self, hash: &str) -> Result<bool, String> {
        self.change(hash, |r| {
            if r.state != "open" {
                return false;
            }
            r.state = "expired";
            true
        })
    }

    /// `beginFill`.
    pub fn begin_fill(
        &mut self,
        hash: &str,
        take: i128,
        floor: i128,
        quoted_out: i128,
    ) -> Result<Option<Executing>, String> {
        let mut out = None;
        self.change(hash, |r| {
            if r.state != "open"
                || r.executing.is_some()
                || take <= 0
                || take > r.remaining
                || quoted_out < floor
            {
                return false;
            }
            let round = r.next_round;
            r.next_round += 1;
            let e = Executing {
                round,
                key: fill_key(&r.order_hash, round),
                take,
                floor,
                quoted_out,
                tx_hash: None,
                uncertain: false,
            };
            out = Some(e.clone());
            r.executing = Some(e);
            r.state = "executing";
            true
        })?;
        Ok(out)
    }

    /// `noteTx`.
    pub fn note_tx(&mut self, hash: &str, tx: &str) -> Result<(), String> {
        self.change(hash, |r| match r.executing.as_mut() {
            Some(e) if e.tx_hash.is_none() && !tx.trim().is_empty() => {
                e.tx_hash = Some(tx.to_owned());
                e.uncertain = true;
                true
            }
            _ => false,
        })
        .map(|_| ())
    }

    /// `markUncertain`.
    pub fn mark_uncertain(&mut self, hash: &str) -> Result<(), String> {
        self.change(hash, |r| match r.executing.as_mut() {
            Some(e) if !e.uncertain && e.tx_hash.is_none() => {
                e.uncertain = true;
                true
            }
            _ => false,
        })
        .map(|_| ())
    }

    /// `applyFill`.
    pub fn apply_fill(&mut self, hash: &str) -> Result<bool, String> {
        self.change(hash, |r| {
            let Some(e) = r.executing.clone() else {
                return false;
            };
            let Some(tx) = e.tx_hash.clone() else {
                return false;
            };
            if e.take > r.remaining || e.quoted_out < e.floor {
                return false;
            }
            r.remaining -= e.take;
            r.fills.push(Fill {
                round: e.round,
                key: e.key,
                amount_in: e.take,
                amount_out: e.quoted_out,
                min_out: e.floor,
                tx_hash: tx,
            });
            r.executing = None;
            r.state = if r.remaining == 0 { "filled" } else { "open" };
            true
        })
    }

    /// `clearExecuting`.
    pub fn clear_executing(&mut self, hash: &str) -> Result<(), String> {
        self.change(hash, |r| {
            if r.state != "executing" {
                return false;
            }
            if r.executing
                .as_ref()
                .is_some_and(|e| e.uncertain && e.tx_hash.is_none())
            {
                return false;
            }
            r.executing = None;
            r.state = "open";
            true
        })
        .map(|_| ())
    }

    fn persist_attempts(&mut self) -> Result<(), String> {
        self.attempts_dirty = false;
        let body = Json::obj([(
            "attempts",
            Json::Array(self.attempts.values().map(Attempt::json).collect()),
        )])
        .compact();
        atomic_write(&self.attempts_path, &body)
    }

    /// Writes row `i` as stored as the journal's next line, in place over its zeros, and syncs it; folds the journal in
    /// once it outgrows the order file.
    fn persist(&mut self, i: usize) -> Result<(), String> {
        if self.attempts_dirty {
            self.persist_attempts()?;
        }
        let Some((_, line)) = self.rows.get(i) else {
            return Ok(());
        };
        let mut buf = String::with_capacity(line.len() + 1);
        buf.push_str(line);
        buf.push('\n');
        let end = self
            .journal_bytes
            .saturating_add(u64::try_from(buf.len()).unwrap_or(u64::MAX));
        while end > self.journal_len {
            self.grow_journal()?;
        }
        let Some(journal) = self.journal.as_ref() else {
            return Err("dex.orders.journal is not open".to_owned());
        };
        journal
            .write_all_at(buf.as_bytes(), self.journal_bytes)
            .and_then(|()| journal.sync_data())
            .map_err(|e| e.to_string())?;
        self.journal_bytes = end;
        if self.journal_bytes > FOLD_AT_LEAST && self.journal_bytes > self.orders_bytes {
            self.compact()?;
        }
        Ok(())
    }

    /// The order file, as the TypeScript writes it: `{"orders":[...]}`, written whole, fsynced and renamed.
    fn write_orders(&mut self) -> Result<(), String> {
        let len: usize = self.rows.iter().map(|(_, s)| s.len() + 1).sum();
        let mut body = String::with_capacity(len + 16);
        body.push_str("{\"orders\":[");
        for (i, (_, s)) in self.rows.iter().enumerate() {
            if i > 0 {
                body.push(',');
            }
            body.push_str(s);
        }
        body.push_str("]}");
        atomic_write(&self.orders_path, &body)?;
        self.orders_bytes = u64::try_from(body.len()).unwrap_or(u64::MAX);
        Ok(())
    }
}
