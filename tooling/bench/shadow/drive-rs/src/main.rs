//! shadow-drive: sends a request file to one or two HTTP/1.1 services over keep-alive, one request at a time, and prints
//! p50/p90/p95/p99 per kind. With two targets it sends each request to both (alternating which goes first) and counts
//! the answers that differ by status or body, after setting aside the fields that are random or the clock by design
//! (`VOLATILE`): a challenge's nonce and seal, a token, an expiry, a venue read's time and age.
//!
//! Usage: shadow-drive --requests FILE --target 127.0.0.1:PORT [--target 127.0.0.1:PORT2] [--warmup N] [--diffs FILE]
//!        shadow-drive --serve-floor PORT       a native server answering every request with one fixed body
//!        shadow-drive --serve-upstream PORT    svc-matching's depth and svc-ops's hide list at fixed answers, natively
//!        shadow-drive --fsync-floor DIR --n N --size BYTES
//!        shadow-drive --journal-floor DIR --n N --size BYTES
//! The request file is JSON lines: {"kind": "...", "method": "GET", "path": "/...", "headers": {..}, "body": "..."|null}.
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Instant;

struct Req {
    kind: String,
    raw: Vec<u8>,
}

struct Conn {
    r: BufReader<TcpStream>,
    w: TcpStream,
}

impl Conn {
    fn open(addr: &str) -> std::io::Result<Conn> {
        let s = TcpStream::connect(addr)?;
        s.set_nodelay(true)?;
        Ok(Conn { r: BufReader::with_capacity(1 << 16, s.try_clone()?), w: s })
    }

    /// Sends one request and reads its whole answer: (status, body).
    fn send(&mut self, raw: &[u8]) -> std::io::Result<(u16, Vec<u8>)> {
        self.w.write_all(raw)?;
        let mut line = String::new();
        self.r.read_line(&mut line)?;
        let status: u16 = line.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
        let mut len: Option<usize> = None;
        let mut chunked = false;
        loop {
            line.clear();
            self.r.read_line(&mut line)?;
            let l = line.trim_end();
            if l.is_empty() {
                break;
            }
            if let Some((k, v)) = l.split_once(':') {
                let k = k.trim().to_ascii_lowercase();
                let v = v.trim();
                if k == "content-length" {
                    len = v.parse().ok();
                } else if k == "transfer-encoding" && v.eq_ignore_ascii_case("chunked") {
                    chunked = true;
                }
            }
        }
        let mut body = Vec::new();
        if chunked {
            loop {
                line.clear();
                self.r.read_line(&mut line)?;
                let n = usize::from_str_radix(line.trim().split(';').next().unwrap_or("0"), 16).unwrap_or(0);
                if n == 0 {
                    line.clear();
                    self.r.read_line(&mut line)?;
                    break;
                }
                let start = body.len();
                body.resize(start + n, 0);
                self.r.read_exact(&mut body[start..])?;
                line.clear();
                self.r.read_line(&mut line)?;
            }
        } else if let Some(n) = len {
            body.resize(n, 0);
            self.r.read_exact(&mut body)?;
        }
        Ok((status, body))
    }
}

fn load(path: &str) -> Vec<Req> {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    text.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let v: serde_json::Value = serde_json::from_str(l).unwrap_or_else(|e| panic!("bad request line: {e}"));
            let method = v["method"].as_str().unwrap_or("GET");
            let path = v["path"].as_str().unwrap_or("/");
            let body = v["body"].as_str();
            let mut raw = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: keep-alive\r\n");
            if let Some(h) = v["headers"].as_object() {
                for (k, val) in h {
                    raw.push_str(&format!("{k}: {}\r\n", val.as_str().unwrap_or("")));
                }
            }
            match body {
                Some(b) => raw.push_str(&format!("content-length: {}\r\n\r\n{b}", b.len())),
                None => raw.push_str("\r\n"),
            }
            Req { kind: v["kind"].as_str().unwrap_or("?").to_string(), raw: raw.into_bytes() }
        })
        .collect()
}

fn quantile(v: &mut [u64], q: f64) -> u64 {
    if v.is_empty() {
        return 0;
    }
    v.sort_unstable();
    let i = ((q * v.len() as f64).ceil() as usize).clamp(1, v.len()) - 1;
    v[i]
}

/// Keys whose values are random or read from the clock by design; both services' answers carry them, never equal.
const VOLATILE: [&str; 13] = [
    "challenge",
    "nonce",
    "expiresAt",
    "sessionExpiresAt",
    "challengeExpiresAt",
    "accessToken",
    "refreshToken",
    "accessExpiresAt",
    "refreshExpiresAt",
    "observedAt",
    "asOf",
    "ageMs",
    "latencyMs",
];

fn settle(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(m) => {
            for (k, x) in m.iter_mut() {
                if VOLATILE.contains(&k.as_str()) {
                    *x = serde_json::Value::String("<volatile>".into());
                } else {
                    settle(x);
                }
            }
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(settle),
        _ => {}
    }
}

/// The body as compared: JSON with its volatile fields set aside (key order kept: `preserve_order`), else the bytes.
fn comparable(body: &[u8]) -> Vec<u8> {
    match serde_json::from_slice::<serde_json::Value>(body) {
        Ok(mut v) => {
            settle(&mut v);
            serde_json::to_vec(&v).unwrap_or_default()
        }
        Err(_) => body.to_vec(),
    }
}

/// svc-matching's depth and svc-ops's hide list at fixed answers, read by both services alike (part of the floor).
fn upstream_body(path: &str) -> Option<&'static [u8]> {
    if path.starts_with("/trpc/protocolListing.hidden") {
        Some(br#"{"result":{"data":{"asOf":"2026-12-08T00:00:00.000Z","pools":[],"markets":[{"symbol":"HIDDEN-USD"}]}}}"#)
    } else if path.starts_with("/markets/") {
        Some(br#"{"sequence":7,"bids":[["99.5","3"],["99","10"]],"asks":[["100.5","2"],["101","10"]]}"#)
    } else {
        None
    }
}

/// The native loopback floor: a one-thread HTTP/1.1 server answering every request with a fixed JSON body.
fn serve_floor(port: &str) {
    serve(port, |_| Some(br#"{"result":{"data":{"ok":true,"service":"floor"}}}"#));
}

/// A keep-alive HTTP/1.1 server, one thread per connection, answering each request from its path.
fn serve(port: &str, answer: fn(&str) -> Option<&'static [u8]>) {
    let l = std::net::TcpListener::bind(format!("127.0.0.1:{port}")).expect("bind floor");
    for s in l.incoming().flatten() {
        std::thread::spawn(move || {
            let _ = s.set_nodelay(true);
            let mut r = BufReader::new(s.try_clone().expect("clone"));
            let mut w = s;
            let mut line = String::new();
            loop {
                let mut len = 0usize;
                line.clear();
                if r.read_line(&mut line).unwrap_or(0) == 0 {
                    return;
                }
                let path = line.split(' ').nth(1).unwrap_or("/").to_owned();
                loop {
                    line.clear();
                    if r.read_line(&mut line).unwrap_or(0) == 0 {
                        return;
                    }
                    let l = line.trim_end();
                    if l.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = l.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                let mut b = vec![0u8; len];
                if r.read_exact(&mut b).is_err() {
                    return;
                }
                let (status, body) = match answer(&path) {
                    Some(b) => ("200 OK", b),
                    None => ("404 Not Found", &b"{}"[..]),
                };
                let head = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n", body.len());
                if w.write_all(head.as_bytes()).and_then(|_| w.write_all(body)).is_err() {
                    return;
                }
            }
        });
    }
}

/// The disk floor: write a small file, fsync it and rename it over another, as the order store does per order.
fn fsync_floor(dir: &str, n: usize, size: usize) {
    let body = vec![b'x'; size];
    let mut v = Vec::with_capacity(n);
    for i in 0..n {
        let t0 = Instant::now();
        let tmp = format!("{dir}/f.{i}.tmp");
        let mut f = std::fs::File::create(&tmp).expect("create");
        f.write_all(&body).expect("write");
        f.sync_all().expect("fsync");
        drop(f);
        std::fs::rename(&tmp, format!("{dir}/f.json")).expect("rename");
        v.push(t0.elapsed().as_nanos() as u64);
    }
    let (p50, p99, max) = (quantile(&mut v, 0.5), quantile(&mut v, 0.99), quantile(&mut v, 1.0));
    println!("fsync-floor {size}B        n={n:>6} p50={:>6}us p99={:>6}us max={:>6}us", p50 / 1000, p99 / 1000, max / 1000);
}

/// The order journal's floor: a line written in place over zeros synced ahead of it, then `fdatasync`, as svc-dex's
/// book does per order (crates/svc-dex/src/order/book.rs).
fn journal_floor(dir: &str, n: usize, size: usize) {
    use std::os::unix::fs::FileExt as _;
    let path = format!("{dir}/journal-floor");
    let mut f = std::fs::File::create(&path).expect("create");
    f.write_all(&vec![0u8; n * size]).expect("zeros");
    f.sync_all().expect("fsync");
    let line = vec![b'x'; size];
    let mut v = Vec::with_capacity(n);
    for i in 0..n {
        let t0 = Instant::now();
        f.write_all_at(&line, (i * size) as u64).expect("write");
        f.sync_data().expect("fdatasync");
        v.push(t0.elapsed().as_nanos() as u64);
    }
    drop(f);
    std::fs::remove_file(&path).expect("remove");
    let (p50, p99, max) = (quantile(&mut v, 0.5), quantile(&mut v, 0.99), quantile(&mut v, 1.0));
    println!("journal-floor {size}B      n={n:>6} p50={:>6}us p99={:>6}us max={:>6}us", p50 / 1000, p99 / 1000, max / 1000);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let opt = |n: &str| args.iter().position(|a| a == n).and_then(|i| args.get(i + 1)).cloned();
    if let Some(p) = opt("--serve-floor") {
        serve_floor(&p);
        return;
    }
    if let Some(p) = opt("--serve-upstream") {
        serve(&p, upstream_body);
        return;
    }
    if let Some(d) = opt("--journal-floor") {
        let n = opt("--n").and_then(|v| v.parse().ok()).unwrap_or(1000);
        let size = opt("--size").and_then(|v| v.parse().ok()).unwrap_or(1000);
        journal_floor(&d, n, size);
        return;
    }
    if let Some(d) = opt("--fsync-floor") {
        let n = opt("--n").and_then(|s| s.parse().ok()).unwrap_or(1000);
        let size = opt("--size").and_then(|s| s.parse().ok()).unwrap_or(1000);
        fsync_floor(&d, n, size);
        return;
    }
    let targets: Vec<String> =
        args.iter().enumerate().filter(|(_, a)| *a == "--target").filter_map(|(i, _)| args.get(i + 1).cloned()).collect();
    let reqs = load(&opt("--requests").expect("--requests FILE"));
    let warmup: usize = opt("--warmup").and_then(|s| s.parse().ok()).unwrap_or(200);
    let diffs_out = opt("--diffs");
    let mut conns: Vec<Conn> = targets.iter().map(|t| Conn::open(t).unwrap_or_else(|e| panic!("connect {t}: {e}"))).collect();

    for i in 0..warmup.min(reqs.len()) {
        for c in conns.iter_mut() {
            c.send(&reqs[i].raw).expect("warm-up send");
        }
    }
    // per target: kind -> latencies (ns); statuses per kind
    let mut lat: Vec<BTreeMap<String, Vec<u64>>> = vec![BTreeMap::new(); conns.len()];
    let mut statuses: BTreeMap<String, BTreeMap<u16, usize>> = BTreeMap::new();
    let mut diffs = 0usize;
    let mut diff_lines = String::new();
    for (i, r) in reqs.iter().enumerate() {
        let n = conns.len();
        let mut answers: Vec<(u16, Vec<u8>)> = vec![(0, Vec::new()); n];
        for k in 0..n {
            let t = (k + i) % n; // alternate who goes first
            let t0 = Instant::now();
            let a = conns[t].send(&r.raw).unwrap_or_else(|e| panic!("send to {}: {e}", targets[t]));
            let ns = t0.elapsed().as_nanos() as u64;
            lat[t].entry(r.kind.clone()).or_default().push(ns);
            lat[t].entry("ALL".into()).or_default().push(ns);
            answers[t] = a;
        }
        *statuses.entry(r.kind.clone()).or_default().entry(answers[0].0).or_default() += 1;
        if n == 2 && (answers[0].0 != answers[1].0 || comparable(&answers[0].1) != comparable(&answers[1].1)) {
            diffs += 1;
            if diff_lines.len() < 200_000 {
                diff_lines.push_str(&format!(
                    "{} {}\n  A {} {}\n  B {} {}\n",
                    i,
                    r.kind,
                    answers[0].0,
                    String::from_utf8_lossy(&answers[0].1),
                    answers[1].0,
                    String::from_utf8_lossy(&answers[1].1)
                ));
            }
        }
    }
    for (t, m) in lat.iter_mut().enumerate() {
        for (k, v) in m.iter_mut() {
            let st = statuses.get(k).map(|s| format!("{s:?}")).unwrap_or_default();
            let q: Vec<u64> = [0.5, 0.9, 0.95, 0.99, 1.0].iter().map(|x| quantile(v, *x) / 1000).collect();
            println!(
                "{:<22} {:<20} n={:>6} p50={:>6}us p90={:>6}us p95={:>6}us p99={:>6}us max={:>6}us status={st}",
                targets[t], k, v.len(), q[0], q[1], q[2], q[3], q[4]
            );
        }
    }
    if conns.len() == 2 {
        println!("diffs={diffs} of {}", reqs.len());
        if let Some(p) = diffs_out {
            std::fs::write(p, diff_lines).expect("write diffs");
        }
    }
}
