# tiny_http 0.12.2

The HTTP server used by service-kit, svc-bank, svc-ledger and svc-tax through path dependencies.
Licence: MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`).

- **Source:** the crates.io package `tiny_http-0.12.2.crate`, SHA-256
  `22826deb6e42ee87fd85d2a0a786edcfe5038beadc483f9ad4b5c51dba37e215`.
  Keep both licences, the short local README, and the published manifest without the example, integration test
  and benchmark targets whose files are outside `src/`.
- **Worker pool (#9432):** 0.12.2 includes this fix and its regression test upstream. `TaskPool::dispatch` starts
  another worker when `waiting_tasks <= queue.len()` so queued connections cannot reserve the same worker twice.
- **Local fix (project-state#4572):** `src/connection.rs`, `Listener::accept` sets `TCP_NODELAY` on each accepted
  connection. A response is written as its head and then its body; a body past the 1 KiB write buffer went out as a
  second small write, which Nagle held until the client's delayed ACK, so every answer over about 900 bytes took 40 ms
  more (svc-dex's `order.createTrigger`: p50 43 ms against the TypeScript's 8 ms). Node's HTTP server sets `noDelay` by
  default, so the TypeScript services never waited.

- **Local request limits (project-state#5988).** The socket and HTTP framing live here. The service receives
  an already complete request, including for chunked bodies and clients that ask for 100 Continue. The
  connection task applies a five-second idle timeout and a thirty-second budget per request. Headers
  have 64 KiB and each decoded body has 1 MiB, matching the usual edge setting. The HTTP services use
  ordinary request and response bodies. They do not use this server for protocol upgrades.

From the repository root, compare the upstream src directory with `crates/vendor/tiny_http/src`.
The local changes are in `connection.rs`, `lib.rs`, `client.rs` and `request.rs`.
