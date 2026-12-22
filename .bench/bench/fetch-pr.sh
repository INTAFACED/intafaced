#!/usr/bin/env bash
# public facts of one pull request into files: itself, its files, the walks at its head, its browser run and that run's report
n=$1; D=$2/$n; R=repos/INTAFACED/intafaced; mkdir -p "$D"; [ -f "$D/done" ] && exit 0
gh api $R/pulls/$n > "$D/pull.json" || exit 1
gh api --paginate "$R/pulls/$n/files?per_page=100" --jq '.[]|.filename,(.previous_filename//empty)' > "$D/files.txt" || exit 1
sha=$(jq -r .head.sha "$D/pull.json")
gh api "$R/git/trees/$sha:apps%2Fcustomer%2Ftests%2Freal-app" > "$D/walks.json" || exit 1
gh api "$R/actions/workflows/real-app-journeys.yml/runs?head_sha=$sha&event=pull_request&per_page=100" > "$D/runs.json" || exit 1
if grep -qxE "docs/roadmap/journeys.json|docs/runbooks/journey-baseline.json" "$D/files.txt"; then gh api -H 'Accept: application/vnd.github.raw+json' "$R/contents/docs/roadmap/journeys.json?ref=$sha" > "$D/list.json"; gh api -H 'Accept: application/vnd.github.raw+json' "$R/contents/docs/runbooks/journey-baseline.json?ref=$sha" > "$D/baseline.json"; fi
id=$(jq -r '[.workflow_runs[]]|sort_by(-.id)|.[0]|select(.status=="completed")|.id' "$D/runs.json")
[ -n "$id" ] && gh run download "$id" -R INTAFACED/intafaced --name real-app-journeys --dir "$D/report" 2>"$D/dl.err"
touch "$D/done"
