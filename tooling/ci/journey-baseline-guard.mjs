#!/usr/bin/env node
// The list of steps allowed to fail is gone, and so is what guarded it (project-state#5207). A pull request whose checks
// started before that still calls this file from main, also when they are run again. The change that deletes
// docs/runbooks/journey-baseline.json deletes this too.
console.log('journey-baseline-guard: the list it guarded is gone, so there is nothing to judge');
