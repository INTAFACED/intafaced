# Post-quantum exposure index: method

An open, repeatable scan of trading venues' post-quantum exposure. Anyone can run it and get the same kind of result:

```sh
node tooling/pq-index/scan.mjs --out pq-index.json      # Node 22.20 or later (its OpenSSL offers X25519MLKEM768)
```

It runs by hand, from a machine whose TLS reaches the venues directly, not from CI: a scan from CI on a schedule is
standing contact with outside companies' servers, which is the owner's to allow (AGENTS.md, floor 7). CI runs only
`scan.test.mjs`, against servers on loopback, with the other tooling tests. The results are not committed here:
publishing them is the owner's decision.

## The venues

`venues.json`, which the owner sets: per venue its web app, API and websocket hosts (each scanned on port 443), a public
WebAuthn registration options URL if one exists, and the facts only its public docs give.

## What is measured, per venue

| #   | Measure                            | How it is read                                                                                                                                                                                                            | Scored                                                             |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Key exchange                       | Per host, one TLS 1.3 handshake offering `X25519MLKEM768` alone. A handshake that completes is _accepts_; one the server ends with a TLS alert or TLS-layer error is _refuses_; a timeout or network error is _not read_. | No: reported only (every venue scanned on 4 Dec 2026 accepted it). |
| 2   | Certificate signature              | The leaf certificate's outer `signatureAlgorithm` OID, from a default handshake that trusts only Node's bundled public roots. Passes only when every host read signs with ML-DSA (FIPS 204) or SLH-DSA (FIPS 205).        | Yes                                                                |
| 3   | Post-quantum passkeys              | The venue's WebAuthn registration options (`pubKeyCredParams`): passes when they offer ML-DSA (COSE -48, -49 or -50). Not read when the venue publishes no such endpoint.                                                 | Yes                                                                |
| 4   | Account signature for moving funds | From the venue's public docs (for example secp256k1 ECDSA), entered in `venues.json` with its URL and the date it was read. Passes only when post-quantum.                                                                | Yes                                                                |
| 5   | Post-quantum roadmap               | From the venue's public docs: a published roadmap, with its link and date, entered the same way.                                                                                                                          | Yes                                                                |

## Rules

- Every fact carries its source (the host handshaken, or a URL) and the time or date it was read.
- A measure that can't be read is `not read`, with the reason, never a pass or a fail. The score is the passes over the
  scored measures that were read (`passed of read, of 4`); a venue with none read shows `not read`, never a score.
- The scan trusts only the public root store. A path whose TLS is intercepted (an egress gateway or a corporate proxy)
  fails verification and is `not read`: what it would measure is the gateway, not the venue.
- A docs fact without an `https` source and a `YYYY-MM-DD` date stops the run before any host is reached.
- The scan refuses to start on a Node whose OpenSSL can't offer the hybrid group, so no venue is reported as refusing a
  group the client never offered.

## Proof

`scan.test.mjs` runs servers on loopback: one offering only X25519 is recorded as _refuses_, one offering the hybrid
group as _accepts_, and one whose certificate the public roots don't trust as _not read_ with no score.
