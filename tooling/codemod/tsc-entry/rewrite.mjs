#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const BARE = /(^|[\s&|;(])(?:npx |pnpm exec )?tsc(?=\s|$)/g;

export function rewrite(script, dir) {
  const entry = relative(join(REPO, dir), join(REPO, 'tooling', 'scripts', 'tsc.mjs'));
  return script.replace(BARE, `$1node ${entry}`);
}

function main() {
  const files = execFileSync('git', ['ls-files', '*package.json', 'package.json'], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean);
  const changed = [];
  for (const file of files) {
    const text = readFileSync(join(REPO, file), 'utf8');
    let next = text;
    for (const [name, script] of Object.entries(JSON.parse(text).scripts ?? {})) {
      const to = rewrite(script, dirname(file));
      if (to === script) continue;
      changed.push(`${file} ${name}`);
      next = next.replace(`${JSON.stringify(name)}: ${JSON.stringify(script)}`, `${JSON.stringify(name)}: ${JSON.stringify(to)}`);
    }
    if (next !== text && !process.argv.includes('--check')) writeFileSync(join(REPO, file), next);
  }
  if (changed.length) console.log(changed.join('\n'));
  if (process.argv.includes('--check') && changed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
