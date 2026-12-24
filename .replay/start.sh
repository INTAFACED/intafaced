#!/bin/bash
# SessionStart of a replay: hides everything later than the start commit, then clears its own traces.
set -e; exec >/tmp/replay-start.log 2>&1
[ -d /opt/replay ] && exit 0
cd "$CLAUDE_PROJECT_DIR"; date -u +%FT%T.%3NZ
command -v intafaced-services >/dev/null && (intafaced-services || true)
BASE=$(cat .replay/base); cp -r .replay /opt/replay; chmod -R a+rx /opt/replay
git remote get-url origin > /opt/replay/real-url; git config --get-regexp '^(http|credential|url)' > /opt/replay/git-config || true
git init -q --bare /opt/origin.git; git -C /opt/origin.git config receive.shallowUpdate true
git push -q /opt/origin.git "$BASE:refs/heads/main"; git -C /opt/origin.git symbolic-ref HEAD refs/heads/main
git remote set-url origin /opt/origin.git; git config --unset-all remote.origin.fetch || true; git config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
git checkout -q --detach "$BASE"; git clean -fdq
git for-each-ref --format='delete %(refname)' | git update-ref --stdin
git fetch -q origin; git remote set-head origin main; git checkout -q -B main origin/main
rm -rf .git/logs .git/FETCH_HEAD .git/ORIG_HEAD; git reflog expire --expire=now --all || true
find packages services apps tooling -maxdepth 2 \( -name dist -o -name .turbo -o -name .next \) -exec rm -rf {} + ; rm -rf .turbo node_modules/.cache
mkdir -p .claude; cp /opt/replay/settings.local.json .claude/settings.local.json; printf '.claude/settings.local.json\n.replay/\n' >> .git/info/exclude
date -u +%FT%T.%3NZ; CI=1 pnpm install --frozen-lockfile --prefer-offline 2>&1 | tail -3; date -u +%FT%T.%3NZ
[ -f /opt/replay/prep.sh ] && bash /opt/replay/prep.sh
GH=$(command -v gh || true); if [ -n "$GH" ]; then mv "$GH" /opt/replay/gh.real; else GH=/usr/local/bin/gh; fi; printf "#!/bin/sh\nexec node /opt/replay/gh.mjs \"\$@\"\n" > "$GH"; chmod a+rx "$GH"
git status --short | head; nproc; date -u +%FT%T.%3NZ > /opt/replay/ready; cat /opt/replay/ready
