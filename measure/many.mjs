// node many.mjs <folder with old and new> <rec.json> <out> : both builds in turns, so that a slow minute of the machine hits both
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const [dists, rec, out] = process.argv.slice(2),
  here = path.dirname(fileURLToPath(import.meta.url)),
  all = [],
  how = process.env.HOW ?? 'ahead';
const one = (w, n, ...more) => {
  const o = path.join(out, `${w}-${how}-${n}`);
  const r = spawnSync(process.execPath, [path.join(here, 'run.mjs'), path.join(dists, w), rec, o, how, ...more], {
    encoding: 'utf8',
    timeout: 100000,
    env: { ...process.env, READY_MS: '40000' },
  });
  process.stdout.write(
    `== ${w} ${how} ${n}\n${r.stdout}${r.stderr
      .split('\n')
      .filter((l) => /^said|Error|error/.test(l))
      .join('\n')
      .slice(0, 600)}\n`,
  );
  try {
    all.push({ w, how, n, ...JSON.parse(r.stdout.split('\n')[0]) });
  } catch {}
};
for (let n = 1; n <= +(process.env.TIMES ?? 6); n++) for (const w of n % 2 ? ['old', 'new'] : ['new', 'old']) one(w, n);
for (const w of ['old', 'new']) one(w, 'trace', 'trace', 'shots');
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (const w of ['old', 'new']) {
  const r = all.filter((x) => x.w === w && x.n !== 'trace');
  console.log(
    `RESULT ${process.platform} ${how} ${w}: first picture ${mid(r.map((x) => x.firstPicture))} ms (${r.map((x) => x.firstPicture).join(', ')}), first frame ${mid(r.map((x) => x.frame))}, canvases ${r.map((x) => x.canvases).join(', ')}`,
  );
}
fs.writeFileSync(path.join(out, 'all.json'), JSON.stringify(all, null, 1));
