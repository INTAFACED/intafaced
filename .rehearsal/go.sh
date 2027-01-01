#!/bin/bash
# From the key to INTAFACED running on the new server, in one go. Safe to run again. ONLY=address skips making the server.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); log=$here/go.log; key=${KEY:-$HOME/.ssh/server-test_ed25519}; user=${SSH_USER:-ubuntu}; port=${SSH_PORT:-22}
step(){ printf '%s  %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$log"; }
if [ -n "${ONLY:-}" ]; then echo "$ONLY" > "$here/address"; else
  step "making the server"
  "$here/launch.sh" 2>&1 | tee -a "$log"
fi
A=$(cat "$here/address"); S=(-i "$key" -p "$port" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$here/known_hosts" -o ConnectTimeout=8 -o ServerAliveInterval=20 -o BatchMode=yes "$user@$A")
up=; for i in $(seq 40); do ssh "${S[@]}" true 2>/dev/null && { up=1; break; }; sleep 5; done; [ -n "$up" ] || { step "no answer over SSH"; exit 1; }
step "server answers"
tar -C "$here" -cf - setup.sh disk.sh app.sh app-check.sh walk.sh steady.sh | ssh "${S[@]}" 'mkdir -p ~/s && tar -C ~/s -xf -'
step "setup";          ssh "${S[@]}" 'bash ~/s/setup.sh' 2>&1 | tail -5 | tee -a "$log"
step "saving and database"; ssh "${S[@]}" 'bash ~/s/disk.sh' | tee -a "$log"
[ -n "${NO_GEEKBENCH:-}" ] || { step "processor speed"; ssh "${S[@]}" '~/gb/Geekbench-6.4.0-Linux/geekbench6 2>&1 | grep -oE "https://browser.geekbench.com/v6/cpu/[0-9]+" | sort -u | head -1 | tee ~/gb/link; l=$(cat ~/gb/link); [ -z "$l" ] || curl -fsSL "$l" | grep -A1 -E "class=.score" | grep -oE "[0-9]{3,6}" | head -2 | paste -sd" " -' | tee -a "$log" || step "processor test gave no score"; }
step "the app";        ssh "${S[@]}" 'bash ~/s/app.sh && bash ~/s/app-check.sh' | tee -a "$log"
step "a test visitor trades"; ssh "${S[@]}" 'bash ~/s/walk.sh' | grep -E '✓|✘|passed|failed|walk ended' | tee -a "$log"
step "first steady line"; ssh "${S[@]}" 'bash ~/s/steady.sh' | tee -a "$log"
[ -n "${NO_TIMER:-}" ] || ssh "${S[@]}" 'bash ~/s/steady.sh install' 2>&1 | tail -1 | tee -a "$log"
step "done"
