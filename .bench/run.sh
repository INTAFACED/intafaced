#!/usr/bin/env bash
# one part of the check, on a GitHub machine
set -uo pipefail
S=$RUNNER_TEMP/s; mkdir -p "$S"; cp -r "$GITHUB_WORKSPACE"/new/.bench/. "$S"/; chmod +x "$S"/bin/gh "$S"/bench/*.sh; mkdir -p "$S"/{runs,prs,old,new}
OLD=$GITHUB_WORKSPACE/old NEW=$GITHUB_WORKSPACE/new; export NEW_ROOT=$NEW R=repos/INTAFACED/intafaced
cp "$OLD/docs/roadmap/journeys.json" "$S/old/"
one() { mkdir -p "$1/runs/$2"; gh run download "$2" -R INTAFACED/intafaced --name real-app-journeys --dir "$1/runs/$2" 2>/dev/null || true; }; export -f one
mains() { gh api "$R/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=60" > "$S/mainruns.json"; jq -r '.workflow_runs[]|[.id,.run_number,.conclusion,.run_attempt,.head_sha,.event,.created_at]|@tsv' "$S/mainruns.json" > "$S/runs/list.tsv"
  jq -r "[.workflow_runs[]|select(.conclusion==\"success\" or .conclusion==\"failure\")][0:$1][].id" "$S/mainruns.json" > "$S/ids.txt"; xargs -P 8 -I{} bash -c "one $S {}" < "$S/ids.txt"; }
case $PART in
  pulls-*) mains 10
    case $PART in
      pulls-open) gh api "$R/pulls?state=open&per_page=100" -q '.[]|select(.draft|not)|.number' > "$S/n.txt";;
      pulls-merged) gh api "$R/pulls?state=closed&sort=updated&direction=desc&per_page=100" -q '[.[]|select(.merged_at)][0:40][]|.number' > "$S/n.txt";;
      pulls-older) gh api "$R/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=2" -q '[.[]|select(.merged_at)][]|.number' > "$S/n.txt";;
    esac
    xargs -P 8 -I{} sh -c "$S/bench/fetch-pr.sh {} $S/prs || true" < "$S/n.txt"
    cd "$S/bench"; node seal-compare.mjs "$OLD" "$NEW" $(cat "$S/n.txt");;
  main-runs) mains 25; cd "$OLD"; node "$S/judge.mjs" "$OLD" "$NEW" $(cat "$S/ids.txt"); node "$S/plan.mjs" "$OLD" "$NEW";;
  plants) one "$S" 51167919548; one "$S" 51102508728; cd "$S/bench"; node main.mjs > "$S/a" 2>&1 & (sleep 25; cd "$S/bench"; node guard.mjs > "$S/b" 2>&1; node seal-plants.mjs > "$S/c" 2>&1) & wait; for f in a b c; do echo "== $f"; cut -c1-260 "$S/$f"; done;;
esac
