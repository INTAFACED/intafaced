# Fleet tip images (D26-P2-04)

The running fleet is the image built from the git tip you meant, or it is refused. Proof: `pnpm fleet:tip-images`.

- Local: `pnpm platform:up` always builds `intafaced/app:dev` from this tree; run it again after every fetch.
- Staging: pull the GHCR digest, `docker tag` it to `intafaced/app:dev`, then `up -d --no-build`; building on the host replaces reviewed bytes.
- `intafaced/app:dev` is unqualified and we do not control `docker.io/intafaced/app`: a missing tag makes `compose up` pull a foreign image. Never pull or retag it from Hub, add a second runtime Dockerfile or compose stack, or bring `01_wallet_rpc` into this compose file.
