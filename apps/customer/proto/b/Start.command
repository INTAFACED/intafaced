#!/bin/bash
# Direction B, "One Workspace". Double-click to open it in your browser. Demo data only; it needs no internet.
cd "$(dirname "$0")"
[ -f app/serve.mjs ] && cd app
PORT="${PORT:-47312}"
NODE="$(command -v node || ls /opt/homebrew/bin/node /usr/local/bin/node 2>/dev/null | head -1)"
if [ -z "$NODE" ]; then echo "Node.js is needed to run this. Install it from nodejs.org, then double-click again."; read -r; exit 1; fi
if ! curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
  "$NODE" serve.mjs "$PORT" >/tmp/intafaced-direction-b.log 2>&1 &
  for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.1; done
fi
open "http://127.0.0.1:$PORT/trade/futures"
echo "Direction B is open in your browser. Close this window when you are done; it stops the demo."
wait
