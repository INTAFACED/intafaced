#!/bin/bash
# runs on the new server: what the app and the speed test need
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
while sudo fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1; do sleep 2; done
sudo apt-get -qq update; sudo apt-get -qq install -y build-essential curl git lsof jq fio sysstat postgresql-16 postgresql-contrib >/dev/null
mkdir -p ~/stack-bin ~/gb; cd ~/stack-bin
[ -x node/bin/node ] || { v=$(curl -fsSL https://nodejs.org/dist/index.json | jq -r '[.[]|select(.version|startswith("v24."))][0].version'); mkdir -p node; curl -fsSL "https://nodejs.org/dist/$v/node-$v-linux-x64.tar.xz" | tar xJ --strip-components=1 -C node; }
[ -d ~/gb/Geekbench-6.7.1-Linux ] || curl -fsSL https://cdn.geekbench.com/Geekbench-6.7.1-Linux.tar.gz | tar xz -C ~/gb
echo "setup done"; lscpu | grep -E 'Model name|^CPU\(s\)|Thread'; free -g | sed -n 2p; df -h / | tail -1
