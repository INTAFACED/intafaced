#!/usr/bin/env node
/** Adds up the machines of one run, prints the verdicts, and fails where the run's own check isn't 0. */
import fs from 'node:fs';
import path from 'node:path';
import { mergeRollups, ownCheck, render, verdicts } from './app-rules-rollup.mjs';

const [from, to] = process.argv.slice(2);
const files = fs.readdirSync(from, { recursive: true }).filter((f) => String(f).endsWith('.json'));
const all = files.map((f) => JSON.parse(fs.readFileSync(path.join(from, String(f)), 'utf8'))).filter((r) => r.kind === 'app_rules_v1');
if (all.length === 0) throw new Error('no machine sent anything');
const sum = mergeRollups(all);
const text = render(sum);
fs.mkdirSync(to, { recursive: true });
fs.writeFileSync(path.join(to, 'app-rules.json'), JSON.stringify({ ...sum, verdicts: verdicts(sum) }, null, 1));
fs.writeFileSync(path.join(to, 'app-rules.md'), text);
console.log(text);
if (ownCheck(sum) !== 0) {
  console.error('The run’s own check isn’t 0, so it doesn’t count.');
  process.exitCode = 1;
}
