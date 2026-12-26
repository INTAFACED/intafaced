/** Adds the shards up. Totals in, totals out. */
import fs from 'node:fs';
import path from 'node:path';
import { assertAnonymizedForPublicRepo } from '../replay-lines/classifier.mjs';
const add = (a, b) => { for (const [k, v] of Object.entries(b)) if (typeof v === 'number') a[k] = (a[k] ?? 0) + v; else if (v && typeof v === 'object') add((a[k] ??= {}), v); return a; };
const files = fs.readdirSync(process.argv[2], { recursive: true }).filter((f) => f.endsWith('.json'));
const all = files.reduce((a, f) => add(a, JSON.parse(fs.readFileSync(path.join(process.argv[2], f), 'utf8'))), {});
all.shards = files.length; assertAnonymizedForPublicRepo(all);
fs.writeFileSync(process.argv[3], JSON.stringify(all, null, 2)); console.log(JSON.stringify(all, null, 2));
