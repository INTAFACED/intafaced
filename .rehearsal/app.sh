#!/bin/bash
# the app itself on this server, made-up data only, no key of ours (docs/LOCAL-TEST-STACK.md, "A fresh stack")
set -euo pipefail
export PATH=$HOME/stack-bin/node/bin:$HOME/.cargo/bin:$PATH
export LOCAL_STACK_NATS_BIN=$HOME/stack-bin/nats-server LOCAL_STACK_ANVIL_BIN=$HOME/stack-bin/anvil LOCAL_STACK_STATE=$HOME/.intafaced/local-test-stack
command -v cargo >/dev/null || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y -q >/dev/null
cd ~/stack-bin
if [ ! -x anvil ] || [ ! -x nats-server ]; then
  curl -fsSLo nats.tgz https://github.com/nats-io/nats-server/releases/download/v2.10.24/nats-server-v2.10.24-linux-amd64.tar.gz
  curl -fsSLo foundry.tgz https://github.com/foundry-rs/foundry/releases/download/v1.5.1/foundry_v1.5.1_linux_amd64.tar.gz
  sha256sum -c <<'S'
ee6500f364e3a741b496ae0296c04f2a9d53bbaabac457104ac74596b4a59d85  nats.tgz
73640b01bd9ed29fdb4965085099371f8cf0dbbec3e2086cf54564efc4dcfe88  foundry.tgz
S
  tar -xzf nats.tgz --strip-components=1 nats-server-v2.10.24-linux-amd64/nats-server; tar -xzf foundry.tgz anvil
fi
cd ~; [ -d intafaced ] || git clone -q --filter=blob:none https://github.com/INTAFACED/intafaced.git; cd intafaced
corepack enable; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
s=$SECONDS; pnpm install --frozen-lockfile >~/install.log 2>&1; echo "install $((SECONDS-s)) s"
s=$SECONDS; pnpm local:stack >~/stack.log 2>&1; echo "build and start $((SECONDS-s)) s"
node tooling/scripts/local-test-gates.mjs apply >~/gates.log 2>&1; node tooling/scripts/local-test-gates.mjs verify >>~/gates.log 2>&1
LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE" >~/seed.log 2>&1; echo "app ready"
