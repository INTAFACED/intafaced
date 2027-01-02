#!/bin/sh
# A certificate of this run alone, for the names that lead to this machine.
set -e
mkdir -p "$1" && cd "$1"
openssl req -x509 -newkey rsa:2048 -nodes -days 3 -subj /CN=TEST-rehearsal -keyout cakey.pem -out ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=far -keyout key.pem -out csr.pem 2>/dev/null
printf 'subjectAltName=DNS:api.hyperliquid.xyz,DNS:rpc.hyperliquid.xyz,DNS:arb1.arbitrum.io,DNS:mainnet.base.org,DNS:iris-api.circle.com' > san
openssl x509 -req -in csr.pem -CA ca.pem -CAkey cakey.pem -CAcreateserial -days 3 -extfile san -out cert.pem 2>/dev/null
