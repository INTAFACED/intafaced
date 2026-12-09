//! The order book's journal (`src/order/book.rs`): a process that stops without folding the journal in loses no
//! acknowledged order; a line torn by a crash mid-write is dropped; the folded order file is byte for byte what a book
//! that never stopped writes, which is the TypeScript's format; the journal is folded in as it grows; and a line lands
//! in the journal's zeros, so a write never changes the file's length.
#![allow(clippy::unwrap_used, clippy::indexing_slicing, reason = "a test")]

use std::os::unix::fs::FileExt as _;
use std::path::PathBuf;

use svc_dex::order::book::{Book, NewOrder};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("svc-dex-journal-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn order(i: usize) -> NewOrder {
    NewOrder {
        order_hash: format!("0x{i:064x}"),
        principal_user_id: format!("user-{i}"),
        variant: "buy_below".to_owned(),
        maker: format!("0x{:040x}", i + 1),
        token_in: format!("0x{}", "b".repeat(40)),
        token_out: format!("0x{}", "c".repeat(40)),
        amount_in: 10_000_000_000_000_000_000 + i128::try_from(i).unwrap(),
        trigger_price: 100_000_000_000_000_000_000,
        min_out: 90_000_000_000_000_000,
        expiry: "2099-01-01T00:00:00.000Z".to_owned(),
        slippage_bps: 50,
        signature: format!("0x{}", "1".repeat(130)),
    }
}

/// The same changes, in order: three orders, a second reader on the first.
fn changes(book: &mut Book) {
    for i in 0..3 {
        book.insert(order(i)).unwrap();
    }
    book.grant(&order(0).order_hash, "user-other").unwrap();
}

fn read(path: PathBuf) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

/// The journal's lines: its text up to the first zero byte.
fn lines(d: &std::path::Path) -> String {
    let bytes = std::fs::read(d.join("dex.orders.journal")).unwrap_or_default();
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8(bytes[..end].to_vec()).unwrap()
}

fn journal_len(d: &std::path::Path) -> u64 {
    std::fs::metadata(d.join("dex.orders.journal"))
        .unwrap()
        .len()
}

#[test]
fn a_stopped_process_loses_no_order_and_the_fold_is_what_a_running_one_writes() {
    let kept = dir("kept");
    let mut book = Book::open(&kept).unwrap();
    changes(&mut book);
    book.close().unwrap();
    drop(book);
    assert_eq!(
        journal_len(&kept),
        0,
        "a clean shutdown leaves the journal empty"
    );

    let crashed = dir("crashed");
    let mut book = Book::open(&crashed).unwrap();
    changes(&mut book);
    drop(book); // no fold: the journal holds every change
    assert!(!lines(&crashed).is_empty());

    let book = Book::open(&crashed).unwrap();
    assert_eq!(book.len(), 3);
    assert!(book.allows(&order(0).order_hash, "user-other"));
    assert_eq!(lines(&crashed), "", "opening folds the journal in");
    assert_eq!(
        read(crashed.join("dex.orders.json")),
        read(kept.join("dex.orders.json"))
    );
    assert!(read(kept.join("dex.orders.json")).starts_with("{\"orders\":[{\"orderHash\":\"0x"));
}

#[test]
fn a_line_torn_by_a_crash_is_dropped() {
    let d = dir("torn");
    let mut book = Book::open(&d).unwrap();
    changes(&mut book);
    drop(book);
    // A crash mid-write: the next line's start landed, and a later piece of it landed past bytes that did not.
    let at = lines(&d).len() as u64;
    let j = std::fs::OpenOptions::new()
        .write(true)
        .open(d.join("dex.orders.journal"))
        .unwrap();
    j.write_all_at(b"{\"orderHash\":\"0xdead", at).unwrap();
    j.write_all_at(b"beef\"}\n{\"orderHash\":\"0xfeed\"}\n", at + 4096)
        .unwrap();
    drop(j);
    let mut book = Book::open(&d).unwrap();
    assert_eq!(book.len(), 3);
    assert_eq!(lines(&d), "", "the torn pieces went with the fold");
    // What lands next is read back whole, with nothing of the torn line after it.
    book.insert(order(3)).unwrap();
    drop(book);
    assert_eq!(Book::open(&d).unwrap().len(), 4);
}

#[test]
fn a_line_lands_in_place_and_the_journal_keeps_its_length() {
    let d = dir("in-place");
    let mut book = Book::open(&d).unwrap();
    let made = journal_len(&d);
    assert!(
        made >= 64 * 1024,
        "the journal is made with zeros ahead: {made}"
    );
    book.insert(order(0)).unwrap();
    book.grant(&order(0).order_hash, "user-other").unwrap();
    assert_eq!(
        journal_len(&d),
        made,
        "a line is written over the zeros, not appended"
    );
    assert_eq!(lines(&d).lines().count(), 2);
}

#[test]
fn the_journal_is_folded_in_as_it_grows() {
    let d = dir("grows");
    let mut book = Book::open(&d).unwrap();
    for i in 0..400 {
        book.insert(order(i)).unwrap();
    }
    let journal = lines(&d).len();
    let orders = read(d.join("dex.orders.json")).len();
    assert!(orders > 0, "the order file was written by a fold");
    assert!(
        journal <= orders.max(64 * 1024) + 2048,
        "journal {journal} bytes beside an order file of {orders}"
    );
    drop(book);
    assert_eq!(Book::open(&d).unwrap().len(), 400);
}
