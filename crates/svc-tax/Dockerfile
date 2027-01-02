# svc-tax, the Rust service. Not the Node fleet image: one static-enough binary on a slim Debian, as non-root.
# Built from the workspace root (context `.`): the workspace manifest, its lockfile and the pinned toolchain decide the
# build, `--locked` refuses a lockfile that does not match. The binary serves (`svc-tax`) and applies the `tax` schema's
# migrations (`svc-tax migrate`), which compose runs once before the service starts.

FROM rust:1.100.0-slim-bookworm@sha256:bb875b0f8ce726053e259034848c471840e96bfe591fd52556178ae9a05e6126 AS build
WORKDIR /src
COPY rust-toolchain.toml Cargo.toml Cargo.lock ./
COPY crates ./crates
# One build at a time holds the shared cargo caches: compose builds these images in parallel, and two cargo runs
# unpacking the same crate into one registry cache fail with "File exists (os error 17)" (#6853).
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/src/target,sharing=locked \
    cargo build --release --locked -p svc-tax \
    && cp target/release/svc-tax /svc-tax

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /svc-tax /app/svc-tax
USER nobody
CMD ["/app/svc-tax"]
