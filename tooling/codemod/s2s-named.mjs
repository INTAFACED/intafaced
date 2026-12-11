#!/usr/bin/env node
// Every service client names its S2S key: `s2s?: { signer… }` becomes `s2s: { signer… } | undefined`, and a wiring
// that spreads the key in only when present passes it as it is. Rerunnable: a second run changes nothing.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const SIGNER = /s2s\?: \{ signer: ServiceSigner; mode: ServiceAuthMode \}( \| undefined)?/g;
const SPREAD = /\.\.\.\(([\w.]+) \? \{ s2s: \1 \} : \{\}\)/g;
const files = execFileSync('git', ['ls-files', 'services/*/src/**.ts', 'services/*/test/**.ts', 'packages/*/src/**.ts'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean);
let changed = 0;
for (const file of files) {
  const before = readFileSync(file, 'utf8');
  const after = before
    .replace(SIGNER, 's2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined')
    .replace(SPREAD, (_, key) => `s2s: ${key}`);
  if (after !== before) {
    writeFileSync(file, after);
    changed += 1;
  }
}
console.log(`s2s-named: ${changed} files changed`);
