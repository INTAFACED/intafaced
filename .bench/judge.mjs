import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [, , oldRoot, newRoot, ...ids] = process.argv;
const S = path.dirname(process.argv[1]);
const O = await import(path.join(oldRoot, 'tooling/ci/journey-verdict.mjs'));
const N = await import(path.join(newRoot, 'tooling/ci/journey-verdict.mjs'));
process.chdir(oldRoot);
const shO = await import(path.join(oldRoot, 'tooling/scripts/journey-shards.mjs'));
const shN = await import(path.join(newRoot, 'tooling/scripts/journey-shards.mjs'));
const inp = O.rootInputs(oldRoot);
const nj = N.journeysAt(newRoot);
const list = new Map(
  fs
    .readFileSync(S + '/runs/list.tsv', 'utf8')
    .trim()
    .split('\n')
    .map((l) => l.split('\t'))
    .map((a) => [a[0], a]),
);
for (const id of ids) {
  const L = list.get(id);
  const report = JSON.parse(fs.readFileSync(`${S}/runs/${id}/report.json`, 'utf8'));
  let files;
  try {
    files = execFileSync('git', ['ls-tree', '--name-only', L[4], 'apps/customer/tests/real-app/'], { encoding: 'utf8', cwd: oldRoot })
      .split('\n')
      .filter((f) => f.endsWith('.pw.mjs'))
      .map((f) => f.split('/').pop());
  } catch {
    console.log(id, 'commit not here');
    continue;
  }
  const po = shO.launchFiles(files);
  po.push(...O.withoutWalk(inp.launch, po).map((i) => `${i}: it has no walk left`));
  const ran = new Set(O.testsOf(report).map((t) => t.file));
  const o = O.judgeMain({ report, planned: po, ...inp });
  const pn = shN.launchFiles(files);
  const n = N.judgeMain({ report, planned: pn, journeys: nj });
  const saved = fs.existsSync(`${S}/runs/${id}/failed.json`) ? JSON.parse(fs.readFileSync(`${S}/runs/${id}/failed.json`, 'utf8')) : null;
  const s = (v) => `f${v.failed.length} r${v.retried?.length ?? '-'} m${v.missing.length} u${v.untested?.length ?? '-'}`;
  const same =
    JSON.stringify(o.failed.map((x) => x.file + x.walk + x.state + x.money)) ===
    JSON.stringify(n.failed.map((x) => x.file + x.walk + x.state + x.money));
  console.log(
    L[1],
    L[2],
    'files',
    ran.size,
    'tests',
    O.testsOf(report).length,
    '| saved',
    saved ? s({ ...saved }) : 'none',
    '| old',
    s(o),
    '| new',
    s(n),
    same ? 'failed-same' : 'FAILED DIFFERS',
    'miss old',
    JSON.stringify(o.missing.slice(0, 3)),
    'miss new',
    JSON.stringify(n.missing.slice(0, 3)),
    'untested',
    JSON.stringify(n.untested.slice(0, 12)),
  );
}
