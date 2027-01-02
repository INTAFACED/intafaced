use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::json::{self, Json};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NatsError(pub String);

impl std::fmt::Display for NatsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

fn err(message: impl Into<String>) -> NatsError {
    NatsError(message.into())
}

pub fn stream_name(service: &str, prefix: &str) -> String {
    format!("{prefix}_{}", service.replace('-', "_").to_uppercase())
}

pub fn wildcard(service: &str) -> String {
    format!("intafaced.{service}.>")
}

pub fn stream_config(service: &str, prefix: &str) -> Json {
    Json::obj([
        ("name", Json::str(stream_name(service, prefix))),
        ("subjects", Json::Array(vec![Json::str(wildcard(service))])),
        ("retention", Json::str("limits")),
        ("max_age", Json::int(90 * 24 * 60 * 60 * 1_000_000_000)),
        ("duplicate_window", Json::int(2 * 60 * 1_000_000_000)),
    ])
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PubAck {
    pub stream: String,
    pub seq: u64,
    pub duplicate: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub user: Option<String>,
    pub pass: Option<String>,
    pub token: Option<String>,
}

pub fn parse_server(urls: &str) -> Result<Server, NatsError> {
    let first = urls
        .split(',')
        .map(str::trim)
        .find(|s| !s.is_empty())
        .ok_or_else(|| err("NATS_URL is blank"))?;
    let with_scheme = if first.contains("://") {
        first.to_owned()
    } else {
        format!("nats://{first}")
    };
    let url =
        url::Url::parse(&with_scheme).map_err(|e| err(format!("NATS_URL does not parse: {e}")))?;
    if url.scheme() != "nats" {
        return Err(err(format!(
            "NATS_URL scheme {} is not served (only nats://)",
            url.scheme()
        )));
    }
    let host = url
        .host_str()
        .ok_or_else(|| err("NATS_URL names no host"))?
        .to_owned();
    let decode = |s: &str| crate::trpc::percent_decode(s, false);
    let user = (!url.username().is_empty()).then(|| decode(url.username()));
    let pass = url.password().map(decode);
    let (user, token) = match (&user, &pass) {
        (Some(u), None) => (None, Some(u.clone())),
        _ => (user, None),
    };
    Ok(Server {
        host,
        port: url.port().unwrap_or(4222),
        user,
        pass,
        token,
    })
}

struct Conn {
    writer: TcpStream,
    reader: BufReader<TcpStream>,
    inbox: String,
    next: u64,
    broken: Option<String>,
}

struct Delivered {
    subject: String,
    status: Option<u16>,
    reply_to: Option<String>,
    payload: Vec<u8>,
}

impl Conn {
    fn line(&mut self) -> Result<String, NatsError> {
        let mut line = String::new();
        let n = self
            .reader
            .read_line(&mut line)
            .map_err(|e| err(format!("nats: read: {e}")))?;
        if n == 0 {
            return Err(err("nats: the server closed the connection"));
        }
        Ok(line.trim_end_matches(['\r', '\n']).to_owned())
    }

    fn line_until(
        &mut self,
        stop: &AtomicBool,
        deadline: Instant,
    ) -> Result<Option<String>, NatsError> {
        let mut buf = Vec::new();
        loop {
            match self.reader.read_until(b'\n', &mut buf) {
                Ok(0) => return Err(err("nats: the server closed the connection")),
                Ok(_) if buf.ends_with(b"\n") => {
                    let line =
                        String::from_utf8(buf).map_err(|e| err(format!("nats: read: {e}")))?;
                    return Ok(Some(line.trim_end_matches(['\r', '\n']).to_owned()));
                }
                Ok(_) => return Err(err("nats: the server closed the connection")),
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    if stop.load(Ordering::Relaxed) {
                        return Ok(None);
                    }
                    if Instant::now() >= deadline {
                        return Err(err(format!("nats: read: {e}")));
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => return Err(err(format!("nats: read: {e}"))),
            }
        }
    }

    fn bytes(&mut self, n: usize) -> Result<Vec<u8>, NatsError> {
        let mut buf = vec![0u8; n + 2];
        self.reader
            .read_exact(&mut buf)
            .map_err(|e| err(format!("nats: read: {e}")))?;
        buf.truncate(n);
        Ok(buf)
    }

    fn bytes_until(&mut self, n: usize, deadline: Instant) -> Result<Vec<u8>, NatsError> {
        let mut buf = vec![0u8; n + 2];
        let mut got = 0;
        while got < buf.len() {
            let Some(slice) = buf.get_mut(got..) else {
                break;
            };
            match self.reader.read(slice) {
                Ok(0) => return Err(err("nats: the server closed the connection")),
                Ok(k) => got += k,
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    if Instant::now() >= deadline {
                        return Err(err(format!("nats: read: {e}")));
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => return Err(err(format!("nats: read: {e}"))),
            }
        }
        buf.truncate(n);
        Ok(buf)
    }

    fn send(&mut self, data: &[u8]) -> Result<(), NatsError> {
        self.writer
            .write_all(data)
            .map_err(|e| err(format!("nats: write: {e}")))?;
        self.writer
            .flush()
            .map_err(|e| err(format!("nats: write: {e}")))
    }

    fn until_pong(&mut self) -> Result<(), NatsError> {
        loop {
            let line = self.line()?;
            match line.split(' ').next().unwrap_or("") {
                "PONG" => return Ok(()),
                "PING" => self.send(b"PONG\r\n")?,
                "-ERR" => return Err(err(format!("nats: {}", line.trim_start_matches("-ERR ")))),
                _ => {}
            }
        }
    }

    fn next_message(&mut self) -> Result<Delivered, NatsError> {
        loop {
            let line = self.line()?;
            let parts: Vec<&str> = line.split(' ').filter(|p| !p.is_empty()).collect();
            let number = |s: Option<&&str>| -> Result<usize, NatsError> {
                s.and_then(|v| v.parse().ok())
                    .ok_or_else(|| err(format!("nats: bad line {line:?}")))
            };
            match parts.first().copied() {
                Some("PING") => self.send(b"PONG\r\n")?,
                Some("-ERR") => {
                    return Err(err(format!("nats: {}", line.trim_start_matches("-ERR "))));
                }
                Some("MSG") => {
                    let size = number(parts.last())?;
                    let subject = parts.get(1).copied().unwrap_or("").to_owned();
                    let reply_to =
                        (parts.len() == 5).then(|| parts.get(3).copied().unwrap_or("").to_owned());
                    let payload = self.bytes(size)?;
                    return Ok(Delivered {
                        subject,
                        status: None,
                        reply_to,
                        payload,
                    });
                }
                Some("HMSG") => {
                    let total = number(parts.last())?;
                    let header_len = number(parts.len().checked_sub(2).and_then(|i| parts.get(i)))?;
                    let subject = parts.get(1).copied().unwrap_or("").to_owned();
                    let reply_to =
                        (parts.len() == 6).then(|| parts.get(3).copied().unwrap_or("").to_owned());
                    let mut all = self.bytes(total)?;
                    let payload = all.split_off(header_len.min(all.len()));
                    let head = String::from_utf8_lossy(&all);
                    let status = head
                        .lines()
                        .next()
                        .and_then(|first| first.strip_prefix("NATS/1.0"))
                        .and_then(|rest| rest.split_whitespace().next())
                        .and_then(|code| code.parse().ok());
                    return Ok(Delivered {
                        subject,
                        status,
                        reply_to,
                        payload,
                    });
                }
                _ => {}
            }
        }
    }

    fn next_message_until(
        &mut self,
        stop: &AtomicBool,
        deadline: Instant,
    ) -> Result<Option<Delivered>, NatsError> {
        loop {
            let Some(line) = self.line_until(stop, deadline)? else {
                return Ok(None);
            };
            let parts: Vec<&str> = line.split(' ').filter(|p| !p.is_empty()).collect();
            let number = |s: Option<&&str>| -> Result<usize, NatsError> {
                s.and_then(|v| v.parse().ok())
                    .ok_or_else(|| err(format!("nats: bad line {line:?}")))
            };
            match parts.first().copied() {
                Some("PING") => self.send(b"PONG\r\n")?,
                Some("-ERR") => {
                    return Err(err(format!("nats: {}", line.trim_start_matches("-ERR "))));
                }
                Some("MSG") => {
                    let size = number(parts.last())?;
                    let subject = parts.get(1).copied().unwrap_or("").to_owned();
                    let reply_to =
                        (parts.len() == 5).then(|| parts.get(3).copied().unwrap_or("").to_owned());
                    let payload = self.bytes_until(size, deadline)?;
                    return Ok(Some(Delivered {
                        subject,
                        status: None,
                        reply_to,
                        payload,
                    }));
                }
                Some("HMSG") => {
                    let total = number(parts.last())?;
                    let header_len = number(parts.len().checked_sub(2).and_then(|i| parts.get(i)))?;
                    let subject = parts.get(1).copied().unwrap_or("").to_owned();
                    let reply_to =
                        (parts.len() == 6).then(|| parts.get(3).copied().unwrap_or("").to_owned());
                    let mut all = self.bytes_until(total, deadline)?;
                    let payload = all.split_off(header_len.min(all.len()));
                    let head = String::from_utf8_lossy(&all);
                    let status = head
                        .lines()
                        .next()
                        .and_then(|first| first.strip_prefix("NATS/1.0"))
                        .and_then(|rest| rest.split_whitespace().next())
                        .and_then(|code| code.parse().ok());
                    return Ok(Some(Delivered {
                        subject,
                        status,
                        reply_to,
                        payload,
                    }));
                }
                _ => {}
            }
        }
    }
}

pub struct JetStream {
    conn: Mutex<Conn>,
    server: Server,
    name: String,
    timeout: Duration,
}

fn random_token() -> Result<String, NatsError> {
    let mut b = [0u8; 11];
    getrandom::fill(&mut b).map_err(|e| err(format!("nats: no randomness for the inbox: {e}")))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

pub fn connect_any(
    host: &str,
    addrs: impl IntoIterator<Item = std::net::SocketAddr>,
    timeout: Duration,
) -> Result<TcpStream, NatsError> {
    let mut last = None;
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, timeout) {
            Ok(stream) => return Ok(stream),
            Err(e) => last = Some(e),
        }
    }
    Err(match last {
        Some(e) => err(format!("nats: connect: {e}")),
        None => err(format!("nats: {host} does not resolve")),
    })
}

fn dial(server: &Server, name: &str, timeout: Duration) -> Result<Conn, NatsError> {
    let addrs = std::net::ToSocketAddrs::to_socket_addrs(&(server.host.as_str(), server.port))
        .map_err(|e| err(format!("nats: {}:{}: {e}", server.host, server.port)))?;
    let stream = connect_any(&server.host, addrs, timeout)?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|e| err(e.to_string()))?;
    stream
        .set_write_timeout(Some(timeout))
        .map_err(|e| err(e.to_string()))?;
    let reader = BufReader::new(stream.try_clone().map_err(|e| err(e.to_string()))?);
    let mut conn = Conn {
        writer: stream,
        reader,
        // Where each service signs in as itself, it may read only what is addressed to it.
        inbox: match &server.user {
            Some(user) => format!("_INBOX.{user}.{}", random_token()?),
            None => format!("_INBOX.{}", random_token()?),
        },
        next: 0,
        broken: None,
    };
    let info = conn.line()?;
    if !info.starts_with("INFO ") {
        return Err(err(format!("nats: expected INFO, got {info:?}")));
    }
    let mut fields = vec![
        ("verbose".to_owned(), Json::Bool(false)),
        ("pedantic".to_owned(), Json::Bool(false)),
        ("lang".to_owned(), Json::str("rust")),
        ("version".to_owned(), Json::str("0.0.0")),
        ("protocol".to_owned(), Json::int(1)),
        ("headers".to_owned(), Json::Bool(true)),
        ("no_responders".to_owned(), Json::Bool(true)),
        ("name".to_owned(), Json::str(name)),
    ];
    if let Some(u) = &server.user {
        fields.push(("user".to_owned(), Json::str(u.clone())));
    }
    if let Some(p) = &server.pass {
        fields.push(("pass".to_owned(), Json::str(p.clone())));
    }
    if let Some(t) = &server.token {
        fields.push(("auth_token".to_owned(), Json::str(t.clone())));
    }
    conn.send(format!("CONNECT {}\r\nPING\r\n", Json::Object(fields).compact()).as_bytes())?;
    conn.until_pong()?;
    let sub = format!("SUB {}.* 1\r\nPING\r\n", conn.inbox);
    conn.send(sub.as_bytes())?;
    conn.until_pong()?;
    Ok(conn)
}

fn exchange(
    conn: &mut Conn,
    subject: &str,
    msg_id: Option<&str>,
    payload: &[u8],
) -> Result<(Option<u16>, Vec<u8>), NatsError> {
    conn.next += 1;
    let reply = format!("{}.{}", conn.inbox, conn.next);
    let mut frame = match msg_id {
        Some(id) => {
            let head = format!("NATS/1.0\r\nNats-Msg-Id: {id}\r\n\r\n");
            let total = head.len() + payload.len();
            let mut f =
                format!("HPUB {subject} {reply} {} {total}\r\n{head}", head.len()).into_bytes();
            f.extend_from_slice(payload);
            f
        }
        None => {
            let mut f = format!("PUB {subject} {reply} {}\r\n", payload.len()).into_bytes();
            f.extend_from_slice(payload);
            f
        }
    };
    frame.extend_from_slice(b"\r\n");
    let out = conn.send(&frame).and_then(|()| {
        loop {
            let m = conn.next_message()?;
            if m.subject == reply {
                break Ok((m.status, m.payload));
            }
        }
    });
    if let Err(e) = &out {
        conn.broken = Some(e.0.clone());
    }
    out
}

impl JetStream {
    pub fn connect(urls: &str, name: &str, timeout: Duration) -> Result<JetStream, NatsError> {
        let server = parse_server(urls)?;
        let conn = dial(&server, name, timeout)?;
        Ok(JetStream {
            conn: Mutex::new(conn),
            server,
            name: name.to_owned(),
            timeout,
        })
    }

    fn request(
        &self,
        subject: &str,
        msg_id: Option<&str>,
        payload: &[u8],
    ) -> Result<(Option<u16>, Vec<u8>), NatsError> {
        let mut conn = self
            .conn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(why) = conn.broken.clone() {
            *conn = dial(&self.server, &self.name, self.timeout).map_err(|e| {
                err(format!(
                    "nats: the connection broke ({why}) and redialling failed: {e}"
                ))
            })?;
        }
        match exchange(&mut conn, subject, msg_id, payload) {
            Ok(answer) => Ok(answer),
            Err(first) => {
                let _ = conn.writer.shutdown(std::net::Shutdown::Both);
                *conn = dial(&self.server, &self.name, self.timeout)
                    .map_err(|e| err(format!("{first}; redialling failed: {e}")))?;
                exchange(&mut conn, subject, msg_id, payload)
                    .map_err(|e| err(format!("{first}; again on a new connection: {e}")))
            }
        }
    }

    fn api(&self, subject: &str, body: &Json) -> Result<Json, NatsError> {
        let (status, payload) = self.request(subject, None, body.compact().as_bytes())?;
        if status == Some(503) {
            return Err(err(
                "nats: no responders: JetStream is not enabled on the server",
            ));
        }
        let text = String::from_utf8_lossy(&payload);
        let answer =
            json::parse(&text).map_err(|e| err(format!("nats: {subject}: {}", e.message)))?;
        if let Some(e) = answer.get("error") {
            let description = match e.get("description") {
                Some(Json::String(d)) => d.clone(),
                _ => e.compact(),
            };
            return Err(err(description));
        }
        Ok(answer)
    }

    pub fn ensure_stream(&self, config: &Json) -> Result<(), NatsError> {
        let Some(Json::String(name)) = config.get("name") else {
            return Err(err("nats: a stream config names no stream"));
        };
        match self.api(&format!("$JS.API.STREAM.CREATE.{name}"), config) {
            Ok(_) => Ok(()),
            Err(e) if e.0.contains("already in use") || e.0.contains("stream name already") => self
                .api(&format!("$JS.API.STREAM.UPDATE.{name}"), config)
                .map(|_| ()),
            Err(e) => Err(e),
        }
    }

    pub fn publish(
        &self,
        subject: &str,
        msg_id: &str,
        payload: &[u8],
    ) -> Result<PubAck, NatsError> {
        if msg_id.contains(['\r', '\n']) {
            return Err(err("nats: a Nats-Msg-Id may not hold a line break"));
        }
        let (status, body) = self.request(subject, Some(msg_id), payload)?;
        if status == Some(503) {
            return Err(err(format!("nats: no stream holds {subject}")));
        }
        let ack = json::parse(&String::from_utf8_lossy(&body))
            .map_err(|e| err(format!("nats: PubAck: {}", e.message)))?;
        if let Some(e) = ack.get("error") {
            return Err(err(match e.get("description") {
                Some(Json::String(d)) => d.clone(),
                _ => e.compact(),
            }));
        }
        let stream = match ack.get("stream") {
            Some(Json::String(s)) => s.clone(),
            _ => return Err(err("nats: PubAck names no stream")),
        };
        let seq = match ack.get("seq") {
            Some(Json::Number(n)) => format!("{n}").parse().unwrap_or(0),
            _ => 0,
        };
        Ok(PubAck {
            stream,
            seq,
            duplicate: matches!(ack.get("duplicate"), Some(Json::Bool(true))),
        })
    }

    pub fn close(&self) {
        let conn = self
            .conn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let _ = conn.writer.shutdown(std::net::Shutdown::Both);
    }
}

pub const DEFAULT_MAX_DELIVER: i64 = 5;

pub const ACK_WAIT_NS: i64 = 30_000_000_000;

pub fn nak_backoff_ms(delivered: u64) -> u64 {
    let attempt = delivered.clamp(1, 4);
    (1_000u64 << (attempt - 1)).min(8_000)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConsumerSpec {
    pub stream: String,
    pub durable: String,
    pub filter_subject: String,
    pub version: i64,
    pub max_deliver: i64,
    pub ack_wait_ns: i64,
}

impl ConsumerSpec {
    pub fn new(service: &str, prefix: &str, subject: &str, version: i64, durable: &str) -> Self {
        ConsumerSpec {
            stream: stream_name(service, prefix),
            durable: durable.to_owned(),
            filter_subject: subject.to_owned(),
            version,
            max_deliver: DEFAULT_MAX_DELIVER,
            ack_wait_ns: ACK_WAIT_NS,
        }
    }

    pub fn config(&self) -> Json {
        Json::obj([
            ("durable_name", Json::str(self.durable.clone())),
            ("ack_policy", Json::str("explicit")),
            ("deliver_policy", Json::str("all")),
            ("filter_subject", Json::str(self.filter_subject.clone())),
            ("max_deliver", Json::int(self.max_deliver)),
            ("ack_wait", Json::int(self.ack_wait_ns)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delivery {
    pub subject: String,
    pub data: Vec<u8>,
    pub delivered: u64,
    pub ack_subject: String,
}

fn delivered_of(ack_subject: &str) -> u64 {
    let tokens: Vec<&str> = ack_subject.split('.').collect();
    let at = if tokens.len() == 9 { 4 } else { 6 };
    tokens.get(at).and_then(|t| t.parse().ok()).unwrap_or(1)
}

#[derive(Debug, Clone, PartialEq)]
pub struct Envelope {
    pub id: String,
    pub subject: String,
    pub version: i64,
    pub occurred_at: String,
    pub producer: String,
    pub idempotency_key: String,
    pub payload: Json,
}

pub fn accept_envelope(data: &[u8], subject: &str, version: i64) -> Result<Envelope, String> {
    let text = std::str::from_utf8(data).map_err(|_| "envelope: not UTF-8".to_owned())?;
    let v = json::parse(text).map_err(|e| format!("envelope: {}", e.message))?;
    let s = |k: &str| match v.get(k) {
        Some(Json::String(s)) => Ok(s.clone()),
        _ => Err(format!("envelope: no {k}")),
    };
    let env = Envelope {
        id: s("id")?,
        subject: s("subject")?,
        version: match v.get("version") {
            Some(Json::Number(n)) => format!("{n}").parse().unwrap_or(-1),
            _ => return Err("envelope: no version".to_owned()),
        },
        occurred_at: match s("occurredAt")? {
            at if crate::time::zod_datetime(&at, true).is_some() => at,
            _ => {
                return Err(
                    "envelope: occurredAt is not an ISO date-time with an offset".to_owned(),
                );
            }
        },
        producer: s("producer")?,
        idempotency_key: s("idempotencyKey")?,
        payload: v.get("payload").cloned().unwrap_or(Json::Null),
    };
    if env.subject != subject {
        return Err(format!(
            "Subject mismatch on delivery from producer \"{}\": subscription expects \"{subject}\", envelope carries \"{}\"",
            env.producer, env.subject
        ));
    }
    if env.version != version {
        return Err(format!(
            "Version mismatch on {subject} from producer \"{}\": envelope v{}, catalog v{version}",
            env.producer, env.version
        ));
    }
    Ok(env)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Consumed<'a> {
    Delivered {
        attempt: u64,
    },
    Failed {
        attempt: u64,
        reason: &'a str,
        abandoned: bool,
    },
    Bus(&'a str),
}

impl JetStream {
    pub fn ensure_consumer(&self, spec: &ConsumerSpec) -> Result<(), NatsError> {
        let create = format!("$JS.API.CONSUMER.CREATE.{}.{}", spec.stream, spec.durable);
        let body = Json::obj([
            ("stream_name", Json::str(spec.stream.clone())),
            ("config", spec.config()),
        ]);
        let live = match self.api(&create, &body) {
            Ok(answer) => answer,
            Err(e) if e.0.contains("already exists") || e.0.contains("already in use") => {
                self.consumer_info(&spec.stream, &spec.durable)?
            }
            Err(e) => return Err(e),
        };
        let Some(Json::Object(mut config)) = live.get("config").cloned() else {
            return Err(err("nats: the consumer's answer holds no config"));
        };
        let number = |k: &str| {
            config
                .iter()
                .find(|(name, _)| name == k)
                .and_then(|(_, v)| match v {
                    Json::Number(n) => format!("{n}").parse::<i64>().ok(),
                    _ => None,
                })
        };
        if number("max_deliver") == Some(spec.max_deliver)
            && number("ack_wait") == Some(spec.ack_wait_ns)
        {
            return Ok(());
        }
        for (k, v) in [
            ("max_deliver", spec.max_deliver),
            ("ack_wait", spec.ack_wait_ns),
        ] {
            match config.iter_mut().find(|(name, _)| name == k) {
                Some(slot) => slot.1 = Json::int(v),
                None => config.push((k.to_owned(), Json::int(v))),
            }
        }
        let update = Json::obj([
            ("stream_name", Json::str(spec.stream.clone())),
            ("config", Json::Object(config)),
            ("action", Json::str("update")),
        ]);
        self.api(&create, &update).map(|_| ())
    }

    pub fn consumer_info(&self, stream: &str, durable: &str) -> Result<Json, NatsError> {
        self.api(
            &format!("$JS.API.CONSUMER.INFO.{stream}.{durable}"),
            &Json::obj([]),
        )
    }

    pub fn next(&self, spec: &ConsumerSpec, wait: Duration) -> Result<Option<Delivery>, NatsError> {
        let never = AtomicBool::new(false);
        self.next_until(spec, wait, self.timeout, &never)
    }

    fn next_until(
        &self,
        spec: &ConsumerSpec,
        wait: Duration,
        poll: Duration,
        stop: &AtomicBool,
    ) -> Result<Option<Delivery>, NatsError> {
        let wait = wait.max(Duration::from_millis(10));
        let poll = poll.min(self.timeout).max(Duration::from_millis(10));
        let mut conn = self.live_conn()?;
        let conn = &mut *conn;
        conn.next += 1;
        let reply = format!("{}.{}", conn.inbox, conn.next);
        let body = Json::obj([
            ("batch", Json::int(1)),
            (
                "expires",
                Json::int(i64::try_from(wait.as_nanos()).unwrap_or(i64::MAX)),
            ),
        ])
        .compact();
        let frame = format!(
            "PUB $JS.API.CONSUMER.MSG.NEXT.{}.{} {reply} {}\r\n{body}\r\n",
            spec.stream,
            spec.durable,
            body.len()
        );
        let deadline = Instant::now() + wait + self.timeout;
        conn.reader
            .get_ref()
            .set_read_timeout(Some(poll))
            .map_err(|e| err(e.to_string()))?;
        let mut stopped = false;
        let out = conn.send(frame.as_bytes()).and_then(|()| {
            loop {
                let Some(m) = conn.next_message_until(stop, deadline)? else {
                    stopped = true;
                    break Ok(None);
                };
                if let Some(ack) = m.reply_to.as_deref().filter(|r| r.starts_with("$JS.ACK.")) {
                    break Ok(Some(Delivery {
                        delivered: delivered_of(ack),
                        ack_subject: ack.to_owned(),
                        subject: m.subject,
                        data: m.payload,
                    }));
                }
                if m.subject != reply {
                    continue;
                }
                match m.status {
                    Some(100) => continue,
                    Some(404 | 408) => break Ok(None),
                    Some(status) => {
                        break Err(err(format!(
                            "nats: the pull ended with status {status}: {}",
                            String::from_utf8_lossy(&m.payload)
                        )));
                    }
                    None => continue,
                }
            }
        });
        let _ = conn.reader.get_ref().set_read_timeout(Some(self.timeout));
        if stopped {
            conn.broken = Some("stopped".to_owned());
            let _ = conn.writer.shutdown(std::net::Shutdown::Both);
        } else if let Err(e) = &out {
            conn.broken = Some(e.0.clone());
        }
        out
    }

    pub fn ack(&self, d: &Delivery) -> Result<(), NatsError> {
        self.answer(d, "+ACK")
    }

    pub fn nak(&self, d: &Delivery, delay: Duration) -> Result<(), NatsError> {
        let ns = i64::try_from(delay.as_nanos()).unwrap_or(i64::MAX);
        self.answer(d, &format!("-NAK {{\"delay\":{ns}}}"))
    }

    fn answer(&self, d: &Delivery, body: &str) -> Result<(), NatsError> {
        if d.ack_subject.contains([' ', '\r', '\n']) {
            return Err(err("nats: a bad ack subject"));
        }
        let mut conn = self.live_conn()?;
        let frame = format!("PUB {} {}\r\n{body}\r\nPING\r\n", d.ack_subject, body.len());
        let out = conn.send(frame.as_bytes()).and_then(|()| conn.until_pong());
        if let Err(e) = &out {
            conn.broken = Some(e.0.clone());
        }
        out
    }

    fn live_conn(&self) -> Result<std::sync::MutexGuard<'_, Conn>, NatsError> {
        let mut conn = self
            .conn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(why) = conn.broken.clone() {
            let _ = conn.writer.shutdown(std::net::Shutdown::Both);
            *conn = dial(&self.server, &self.name, self.timeout).map_err(|e| {
                err(format!(
                    "nats: the connection broke ({why}) and redialling failed: {e}"
                ))
            })?;
        }
        Ok(conn)
    }
}

const IDLE_PULL_WAIT: Duration = Duration::from_secs(20);
const STOP_POLL_MAX: Duration = Duration::from_millis(500);

pub fn consume(
    js: &JetStream,
    spec: &ConsumerSpec,
    wait: Duration,
    stop: &AtomicBool,
    work: &dyn Fn(&Envelope) -> Result<(), String>,
    report: &dyn Fn(Consumed<'_>),
) {
    let pull_wait = wait.max(IDLE_PULL_WAIT);
    let poll = wait.min(STOP_POLL_MAX).max(Duration::from_millis(10));
    let pause = || {
        for _ in 0..4 {
            if stop.load(Ordering::Relaxed) {
                return;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    };
    while !stop.load(Ordering::Relaxed) {
        let d = match js.next_until(spec, pull_wait, poll, stop) {
            Ok(Some(d)) => d,
            Ok(None) => continue,
            Err(e) => {
                report(Consumed::Bus(&e.0));
                pause();
                continue;
            }
        };
        report(Consumed::Delivered {
            attempt: d.delivered,
        });
        let done =
            accept_envelope(&d.data, &spec.filter_subject, spec.version).and_then(|env| work(&env));
        let answered = match done {
            Ok(()) => js.ack(&d),
            Err(reason) => {
                report(Consumed::Failed {
                    attempt: d.delivered,
                    reason: &reason,
                    abandoned: i64::try_from(d.delivered).unwrap_or(i64::MAX) >= spec.max_deliver,
                });
                js.nak(&d, Duration::from_millis(nak_backoff_ms(d.delivered)))
            }
        };
        if let Err(e) = answered {
            report(Consumed::Bus(&e.0));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type Serve = Box<dyn FnOnce(&mut BufReader<TcpStream>, &mut TcpStream) + Send>;

    fn fake_server(serves: Vec<Serve>) -> (u16, std::thread::JoinHandle<usize>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap_or_else(|e| panic!("{e}"));
        let port = listener
            .local_addr()
            .unwrap_or_else(|e| panic!("{e}"))
            .port();
        let handle = std::thread::spawn(move || {
            let mut accepted = 0;
            for serve in serves {
                let (mut out, _) = listener.accept().unwrap_or_else(|e| panic!("{e}"));
                accepted += 1;
                let mut input = BufReader::new(out.try_clone().unwrap_or_else(|e| panic!("{e}")));
                out.write_all(b"INFO {\"server_id\":\"fake\",\"headers\":true}\r\n")
                    .unwrap_or_else(|e| panic!("{e}"));
                let mut pongs = 0;
                while pongs < 2 {
                    let mut line = String::new();
                    input.read_line(&mut line).unwrap_or_else(|e| panic!("{e}"));
                    if line.starts_with("PING") {
                        out.write_all(b"PONG\r\n").unwrap_or_else(|e| panic!("{e}"));
                        pongs += 1;
                    }
                }
                serve(&mut input, &mut out);
            }
            accepted
        });
        (port, handle)
    }

    fn ack_one(input: &mut BufReader<TcpStream>, out: &mut TcpStream) {
        let mut line = String::new();
        input.read_line(&mut line).unwrap_or_else(|e| panic!("{e}"));
        let parts: Vec<&str> = line.split_whitespace().collect();
        assert_eq!(parts.first().copied(), Some("HPUB"), "{line:?}");
        let reply = parts.get(2).copied().unwrap_or("").to_owned();
        let total: usize = parts.last().and_then(|n| n.parse().ok()).unwrap_or(0);
        let mut body = vec![0u8; total + 2];
        input
            .read_exact(&mut body)
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(String::from_utf8_lossy(&body).contains("Nats-Msg-Id: cert:1"));
        let ack = br#"{"stream":"T_ACADEMY","seq":7}"#;
        out.write_all(format!("MSG {reply} 1 {}\r\n", ack.len()).as_bytes())
            .unwrap_or_else(|e| panic!("{e}"));
        out.write_all(ack).unwrap_or_else(|e| panic!("{e}"));
        out.write_all(b"\r\n").unwrap_or_else(|e| panic!("{e}"));
    }

    #[test]
    fn a_connection_the_server_dropped_while_idle_is_dialled_again_and_the_publish_goes_through() {
        let (port, server) = fake_server(vec![
            Box::new(|_input, out| {
                let _ = out.write_all(b"-ERR 'Stale Connection'\r\n");
                let _ = out.shutdown(std::net::Shutdown::Both);
            }),
            Box::new(ack_one),
        ]);
        let js = JetStream::connect(
            &format!("nats://127.0.0.1:{port}"),
            "kit-test",
            Duration::from_secs(5),
        )
        .unwrap_or_else(|e| panic!("{e}"));
        std::thread::sleep(Duration::from_millis(100));
        let ack = js
            .publish("intafaced.academy.x", "cert:1", b"{}")
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((ack.stream.as_str(), ack.seq), ("T_ACADEMY", 7));
        assert_eq!(server.join().unwrap_or_else(|_| panic!("server")), 2);
    }

    #[test]
    fn consume_uses_long_idle_pulls_and_stops_within_a_second_without_bus_errors() {
        let seen_expires = std::sync::Arc::new(Mutex::new(None::<i64>));
        let seen_for_server = std::sync::Arc::clone(&seen_expires);
        let (port, server) = fake_server(vec![Box::new(move |input, _out| {
            let mut line = String::new();
            input.read_line(&mut line).unwrap_or_else(|e| panic!("{e}"));
            let parts: Vec<&str> = line.split_whitespace().collect();
            assert_eq!(parts.first().copied(), Some("PUB"), "{line:?}");
            let total: usize = parts.last().and_then(|n| n.parse().ok()).unwrap_or(0);
            let mut body = vec![0u8; total + 2];
            input
                .read_exact(&mut body)
                .unwrap_or_else(|e| panic!("{e}"));
            body.truncate(total);
            let parsed =
                json::parse(&String::from_utf8_lossy(&body)).unwrap_or_else(|e| panic!("{e:?}"));
            let expires = match parsed.get("expires") {
                Some(Json::Number(n)) => format!("{n}").parse::<i64>().ok(),
                _ => None,
            };
            *seen_for_server
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = expires;
            // Hold the socket open without answering until the client disconnects on stop.
            let mut sink = [0u8; 16];
            let _ = input.read(&mut sink);
        })]);
        let js = JetStream::connect(
            &format!("nats://127.0.0.1:{port}"),
            "kit-test",
            Duration::from_secs(5),
        )
        .unwrap_or_else(|e| panic!("{e}"));
        let spec = ConsumerSpec::new("identity", "INTAFACED", "intafaced.identity.x", 1, "d");
        let stop = AtomicBool::new(false);
        let errors = Mutex::new(Vec::<String>::new());

        let elapsed = std::thread::scope(|s| {
            let handle = s.spawn(|| {
                consume(
                    &js,
                    &spec,
                    Duration::from_secs(2),
                    &stop,
                    &|_| Ok(()),
                    &|c| {
                        if let Consumed::Bus(msg) = c {
                            errors
                                .lock()
                                .unwrap_or_else(std::sync::PoisonError::into_inner)
                                .push(msg.to_owned());
                        }
                    },
                );
            });
            let deadline = Instant::now() + Duration::from_secs(2);
            while seen_expires
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .is_none()
            {
                assert!(Instant::now() < deadline, "pull request never arrived");
                std::thread::sleep(Duration::from_millis(10));
            }
            let stopping = Instant::now();
            stop.store(true, Ordering::Relaxed);
            handle.join().unwrap_or_else(|_| panic!("consume panicked"));
            stopping.elapsed()
        });

        assert_eq!(
            *seen_expires
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
            Some(20_000_000_000),
            "idle pull expires should be 20s"
        );
        assert!(
            elapsed < Duration::from_secs(1),
            "consume took {elapsed:?} to stop"
        );
        let errors = errors
            .into_inner()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        assert!(
            errors.is_empty(),
            "unexpected bus errors on clean stop: {errors:?}"
        );
        assert_eq!(server.join().unwrap_or_else(|_| panic!("server")), 1);
    }
}
