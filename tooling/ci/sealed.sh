#!/usr/bin/env bash
# Keeps something of a public run that only we may read, like the full log of a made-up money day that went wrong: it can describe a fault before it is repaired.
#   sealed.sh seal <folder> <file.tgz.sealed>    on GitHub: to the Linux box's public key, tooling/beta/seal.pub.pem. Needs no secret.
#   sealed.sh open <file.tgz.sealed> <folder>    on the box, with SEAL_KEY naming its private key's file. What comes out stays off this repository.
# One file: 512 bytes of the one-time key, sealed to the box (OAEP, SHA-256), then the packed folder under that key (AES-256).
set -euo pipefail
umask 077
pub="${SEAL_PUB:-$(dirname "$0")/../beta/seal.pub.pem}"
oaep=(-pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256)
aes=(-aes-256-cbc -pbkdf2 -iter 200000)
tmpfile=$(mktemp)
trap 'rm -f "$tmpfile"' EXIT
case "${1:-}" in
  seal)
    openssl rand -hex 32 > "$tmpfile"
    openssl pkeyutl -encrypt -pubin -inkey "$pub" "${oaep[@]}" -in "$tmpfile" > "$3"
    tar -C "$2" -czf - . | openssl enc "${aes[@]}" -salt -pass "file:$tmpfile" >> "$3"
    ;;
  open)
    head -c 512 "$2" | openssl pkeyutl -decrypt -inkey "${SEAL_KEY:?names the file of the private key}" "${oaep[@]}" > "$tmpfile"
    mkdir -p "$3"
    tail -c +513 "$2" | openssl enc -d "${aes[@]}" -pass "file:$tmpfile" | tar -C "$3" -xzf -
    ;;
  *)
    echo 'sealed.sh seal <folder> <file> | open <file> <folder>' >&2
    exit 2
    ;;
esac
