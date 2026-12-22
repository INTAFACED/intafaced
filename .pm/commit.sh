#!/bin/sh
# Temporary: check, format, commit. Never merged.
set -e
node .pm/check.mjs
npx --no-install prettier --write .pm .github/workflows/fresh-exam-5207-*.yml >/dev/null
npx --no-install oxlint .pm
git add -A .pm .github/workflows/fresh-exam-5207-*.yml
git commit -qm "Temporary: $1 (project-state#5207)"
git log --oneline -1
