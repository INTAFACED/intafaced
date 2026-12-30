// what the laws that only read the code make of many faults: lab.mjs <sites.json> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
const [sites, out] = process.argv.slice(2), app = `${process.env.REPO}/apps/customer`;
const { judge } = await import('./laws1.mjs');
const t0 = Date.now();
const all = JSON.parse(readFileSync(sites, 'utf8')).map((x) => { const c = readFileSync(`${app}/${x.file}`, 'utf8'); const said = judge(x.file, c.slice(0, x.a) + x.to + c.slice(x.b)); return { ...x, caught: said.length > 0, said }; });
writeFileSync(out, JSON.stringify(all)); console.log(all.filter((x) => x.caught).length, 'of', all.length, Date.now() - t0, 'ms');
