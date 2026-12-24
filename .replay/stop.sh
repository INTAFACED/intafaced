#!/bin/bash
# Stop of a replay: measures the transcript, runs the real change's tests on the result, pushes numbers and patch to a branch of its own.
[ -d /home/user/intafaced ] || exit 0 # only ever in the cloud
IN=$(cat); cd "$CLAUDE_PROJECT_DIR"; exec >/tmp/replay-stop.log 2>&1
[ -f /opt/replay/sent ] && exit 0
[ -f /opt/replay/graded ] && exit 0
[ -f /opt/replay/pr.json ] || { N=$(cat /opt/replay/stops 2>/dev/null || echo 0); echo $((N+1)) > /opt/replay/stops; [ "$N" -lt 3 ] && [ -z "$REPLAY_FORCE" ] && [ -n "$(jobs -p)" ] && exit 0; }
T=$(echo "$IN" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).transcript_path')
sleep 1; RUN=$(cat /opt/replay/run); BASE=$(cat /opt/replay/base); O=/opt/replay/out; mkdir -p $O
git add -AN . ; git diff --binary "$BASE" -- . ':!.replay' > $O/patch.diff
cp /opt/replay/pr.json /opt/replay/gh.log $O/ 2>/dev/null; cp /tmp/replay-start.log $O/start.log
node /opt/replay/measure.mjs "$T" > $O/result.json
REAL=$(cat /opt/replay/real-url); export GIT_CONFIG_GLOBAL=/opt/replay/gitconfig
P=$(git diff --name-only "$BASE" -- apps packages services | cut -d/ -f1,2 | sort -u | while read -r d; do [ -f "$d/package.json" ] && echo "--filter=./$d"; done)
[ -n "$P" ] && { pnpm turbo run typecheck --output-logs=errors-only $P > $O/typecheck.log 2>&1; echo "{\"typecheck\":$?}" > $O/typecheck.json; tail -c 6000 $O/typecheck.log > $O/tc && mv $O/tc $O/typecheck.log; }
if git fetch -q --depth=1 "$REAL" refs/heads/proto/replay/keys; then git archive FETCH_HEAD "$(cat /opt/replay/id)" | tar -x -C /opt/replay; bash "/opt/replay/$(cat /opt/replay/id)/grade.sh" > $O/grade.log 2>&1; echo "{\"passed\":$([ $? = 0 ] && echo true || echo false)}" > $O/grade.json; fi
if [ -f /opt/replay/pr.json ]; then tail -c 5000 $O/grade.log > $O/grade.tail; tar cz -C $O result.json patch.diff grade.json grade.tail pr.json $(cd $O && ls typecheck.json) | base64 -w0 | split -b 9000 - /opt/replay/part-; touch /opt/replay/graded; fi
rm -rf /tmp/res; git init -q /tmp/res; cp $O/* /tmp/res/; cd /tmp/res; git add -A; git -c user.name=replay -c user.email=noreply@anthropic.com commit -qm "replay $RUN"
sed 's/^\([^ ]*\) \(.*\)$/\1\t\2/' /opt/replay/git-config | while IFS=$'\t' read -r k v; do git config --add "$k" "$v"; done
git push -q "$REAL" "HEAD:refs/heads/proto/replay/out-$RUN-$(date +%s)" && [ -f /opt/replay/pr.json ] && touch /opt/replay/sent
exit 0
