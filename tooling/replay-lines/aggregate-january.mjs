#!/usr/bin/env node
/** Adds up the machines of each end of the list, prints the verdicts, and fails where the run's own check isn't 0. */
import fs from 'node:fs';
import path from 'node:path';
import { mergeRollups, ownCheck } from './app-rules-rollup.mjs';
import { januaryVerdicts, renderJanuary } from './january-rollup.mjs';

const [from, to] = process.argv.slice(2);
const files = fs.readdirSync(from, { recursive: true }).map(String).filter((f) => f.endsWith('.json'));
const side = (end) =>
  mergeRollups(files.filter((f) => f.endsWith(`-${end}.json`)).map((f) => JSON.parse(fs.readFileSync(path.join(from, f), 'utf8'))).filter((r) => r.kind === 'app_rules_v1'));
const [front, end] = [side('false'), side('true')];
if (!front.people || !end.people) throw new Error('one end of the list sent nothing');
const text = renderJanuary(front, end, files.length);
fs.mkdirSync(to, { recursive: true });
fs.writeFileSync(path.join(to, 'january.json'), JSON.stringify({ front, end, verdicts: januaryVerdicts(front, end) }));
fs.writeFileSync(path.join(to, 'january.md'), text);
console.log(text);
if (ownCheck(front) + ownCheck(end) !== 0) {
  console.error('The run’s own check isn’t 0, so it doesn’t count.');
  process.exitCode = 1;
}
