#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { NUMBERS, coldOpen } from './ceilings.mjs';
import { autoRevertOf } from './exact-revert.mjs';

const NAME = 'wire bytes';
const [dist, file] = process.argv.slice(2);
const c = JSON.parse(readFileSync(file, 'utf8')).numbers?.[NAME];
if (!c) console.log(`${file} holds no ${NAME} ceiling yet: nothing to judge by`);
else {
  const n = coldOpen(dist);
  console.log(`${NAME}: ${n.toLocaleString('en')} of ceiling ${c.max.toLocaleString('en')}`);
  const git = (a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const restored = n > c.max ? autoRevertOf(process.env, git(['rev-parse', 'HEAD']).trim(), git) : null;
  if (restored)
    console.log(`main-bisect's automatic revert of ${restored.slice(0, 10)}: it restores ${restored.slice(0, 10)}^, so no count holds it`);
  else if (n > c.max) {
    console.log(
      `::error title=Ceilings::${NAME}: ${n.toLocaleString('en')} is over its ceiling of ${c.max.toLocaleString('en')} (+${(n - c.max).toLocaleString('en')}): ${NUMBERS[NAME].fix}; the ceiling never rises (project-state#4696)`,
    );
    process.exitCode = 1;
  }
}
