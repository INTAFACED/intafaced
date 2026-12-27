#!/usr/bin/env node
/** Adds up the machines of one run of the smaller next order, and fails where the run's own check isn't 0. */
import fs from 'node:fs';
import path from 'node:path';
import { mergeRollups, ownCheck } from './app-rules-rollup.mjs';
import { renderFollow, results } from './follow-rollup.mjs';

const [from, to] = process.argv.slice(2);
const files = fs.readdirSync(from, { recursive: true }).filter((f) => String(f).endsWith('.json')).sort();
const all = files.map((f) => JSON.parse(fs.readFileSync(path.join(from, String(f)), 'utf8'))).filter((r) => r.kind === 'app_rules_v1');
if (all.length === 0) throw new Error('no machine sent anything');
const sum = mergeRollups(structuredClone(all));
const text = renderFollow(sum, all);
fs.mkdirSync(to, { recursive: true });
fs.writeFileSync(path.join(to, 'follow.json'), JSON.stringify({ ...sum, needed: results(sum, all).map(({ words, way, needed, spread }) => ({ words, way, needed, spread })) }, null, 1));
fs.writeFileSync(path.join(to, 'follow.md'), text);
console.log(text);
if (ownCheck(sum) !== 0) {
  console.error('The run’s own check isn’t 0, so it doesn’t count.');
  process.exitCode = 1;
}
