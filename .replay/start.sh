#!/bin/bash
# SessionStart of a replay: cuts everything real first, then hides everything later than the start commit and clears its own traces.
[ -d /home/user/intafaced ] || exit 0 # only ever in the cloud
exec >/tmp/replay-start.log 2>&1
[ -d /opt/replay ] && exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 0
date -u +%FT%T.%3NZ; BASE=$(cat .replay/base); cp -r .replay /opt/replay; chmod -R a+rx /opt/replay
git remote get-url origin > /opt/replay/real-url; git config --get-regexp '^(http|credential|url)' > /opt/replay/git-config
git remote set-url origin /opt/origin.git
cp ~/.gitconfig /opt/replay/gitconfig 2>/dev/null || touch /opt/replay/gitconfig
for u in https://github.com/INTAFACED/intafaced.git https://github.com/INTAFACED/intafaced https://github.com/intafaced/intafaced git@github.com:INTAFACED/intafaced; do git config --global --add url./opt/origin.git.insteadOf "$u"; done
GH=$(command -v gh); if [ -n "$GH" ]; then mv "$GH" /opt/replay/gh.real; else GH=/usr/local/bin/gh; fi
printf '#!/bin/sh\nexec node /opt/replay/gh.mjs "$@"\n' > "$GH"; chmod a+rx "$GH"
# From here nothing real can be reached. A failure takes the words away, so the session has nothing to build.
trap 'echo "FAILED at line $LINENO"; rm -f /opt/replay/words.json; exit 0' ERR
[ "$(git remote get-url origin)" = /opt/origin.git ]; grep -q gh.mjs "$(command -v gh)"
if command -v intafaced-services >/dev/null; then intafaced-services || true; fi
git branch -f replay-base "$BASE"; git init -q --bare /opt/origin.git
git -C /opt/origin.git fetch -q "$PWD" replay-base:refs/heads/main --update-shallow; git -C /opt/origin.git symbolic-ref HEAD refs/heads/main
# The remote answers the way the cloud's own git proxy does; if it doesn't come up, the path stays.
P=$((41000 + RANDOM % 900)); URL="http://local_proxy@127.0.0.1:$P/git/INTAFACED/intafaced"
setsid nohup node /opt/replay/server.mjs $P >/tmp/s.log 2>&1 < /dev/null &
for i in $(seq 40); do if curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$P/"; then
  git config --global "http.http://127.0.0.1:$P.proxy" ""
  for k in $(git config --global --name-only --get-regexp '^url\./opt/origin\.git\.insteadof$' | sort -u); do git config --global --unset-all "$k"; done
  for u in https://github.com/INTAFACED/intafaced.git https://github.com/INTAFACED/intafaced https://github.com/intafaced/intafaced git@github.com:INTAFACED/intafaced; do git config --global --add "url.$URL.insteadOf" "$u"; done
  git remote set-url origin "$URL"; echo "remote up after $i"; break; fi; sleep 0.5; done
git config --unset-all remote.origin.fetch || true; git config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
git checkout -q --detach "$BASE"; git clean -fdq
git for-each-ref --format='delete %(refname)' | git update-ref --stdin
git fetch -q origin; git remote set-head origin main; git checkout -q -B main origin/main
find .git/logs -type f -delete; rm -f .git/FETCH_HEAD .git/ORIG_HEAD
find packages services apps tooling -maxdepth 2 \( -name dist -o -name .turbo -o -name .next \) -exec rm -rf {} + ; rm -rf .turbo node_modules/.cache
mkdir -p .claude; cp /opt/replay/settings.local.json .claude/settings.local.json; printf '.claude/settings.local.json\n.replay/\n' >> .git/info/exclude
date -u +%FT%T.%3NZ; CI=1 pnpm install --frozen-lockfile --prefer-offline > /tmp/i.log 2>&1 || (tail -5 /tmp/i.log; false)
if [ -f /opt/replay/prep.sh ]; then bash /opt/replay/prep.sh; fi
git status --short | head; git log --oneline -2; git branch -a; date -u +%FT%T.%3NZ > /opt/replay/ready; cat /opt/replay/ready
