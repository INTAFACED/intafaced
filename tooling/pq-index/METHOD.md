# Post-quantum exposure index: method

An open, repeatable scan of trading venues' post-quantum exposure: `node tooling/pq-index/scan.mjs --out pq-index.json` (Node 22.20 or later, whose OpenSSL offers X25519MLKEM768).

It runs by hand from a machine whose TLS reaches the venues directly, not from CI: a scheduled scan is standing contact with outside companies' servers, which is the owner's to allow (AGENTS.md, floor 7). CI runs only `scan.test.mjs`, against loopback servers. Results are not committed: publishing them is the owner's decision. `venues.json` is set by the owner.

Measures per venue (1 is reported only; 2 to 5 are scored):

1. Key exchange: one TLS 1.3 handshake offering `X25519MLKEM768` alone. Completes is _accepts_; a TLS alert or TLS-layer error is _refuses_; a timeout or network error is _not read_. Not scored (every venue scanned on 4 Dec 2026 accepted it).
2. Certificate signature: the leaf's outer `signatureAlgorithm` OID from a default handshake trusting only Node's bundled public roots. Passes only when every host read signs with ML-DSA (FIPS 204) or SLH-DSA (FIPS 205).
3. Post-quantum passkeys: the WebAuthn registration options (`pubKeyCredParams`) offer ML-DSA (COSE -48, -49 or -50). Not read when the venue publishes no such endpoint.
4. Account signature for moving funds: from the venue's public docs, entered in `venues.json` with URL and date. Passes only when post-quantum.
5. Post-quantum roadmap: from public docs, a published roadmap with link and date, entered the same way.

Rules:

- Every fact carries its source (host handshaken, or URL) and the time or date read.
- A measure that can't be read is `not read`, with the reason, never a pass or fail. The score is passes over scored measures read (`passed of read, of 4`); a venue with none read shows `not read`, never a score.
- Only the public root store is trusted; an intercepted path (gateway, corporate proxy) fails verification and is `not read`.
- A docs fact without an `https` source and a `YYYY-MM-DD` date stops the run before any host is reached.
- The scan refuses to start on a Node whose OpenSSL can't offer the hybrid group.
