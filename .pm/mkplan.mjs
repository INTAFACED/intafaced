// Temporary: the runs of one push. node .pm/mkplan.mjs <set> <ref> <ids or prefix,...> [per job]. Never merged.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const exam = JSON.parse(readFileSync('.pm/exam.json', 'utf8'));
const plan = [];
for (const spec of process.argv.slice(2)) {
  const [set, ref, svcs, want, per, extra] = spec.split('|');
  // "map": which piece of the code each test runs, one job for these services.
  if (want === 'map') {
    const rust = svcs.split(' ').every((s) => existsSync(`crates/${s}`));
    plan.push({
      name: `map-${svcs.split(' ')[0]}`,
      set,
      ref,
      items: svcs.split(' ').map((svc) => ({ svc })),
      ...(rust
        ? { rust: true, cache: extra || 'rest' }
        : { ts: true, build: svcs, evm: String(extra?.includes('evm') ?? false), java: String(extra?.includes('java') ?? false) }),
    });
    continue;
  }
  const ids = exam
    .filter((m) => want.split(',').some((w) => m.id === w || (w.endsWith('*') && m.id.startsWith(w.slice(0, -1)))))
    .map((m) => m.id);
  const rust = exam.find((m) => m.id === ids[0]).rust === true;
  const n = Math.ceil(ids.length / Number(per));
  for (let i = 0; i < n; i++)
    plan.push({
      name: `${svcs.split(' ')[0]}-${ids[i]}`,
      set,
      ref,
      svcs: svcs.split(' '),
      ids: ids.filter((_, k) => k % n === i),
      ...(rust
        ? { rust: true, cache: extra || 'rest' }
        : { ts: true, build: svcs, evm: String(extra?.includes('evm') ?? false), java: String(extra?.includes('java') ?? false) }),
    });
}
writeFileSync('.pm/plan.json', JSON.stringify(plan, null, 1));
writeFileSync('.pm/max', process.env.MAX ?? '12');
console.log(plan.length, 'jobs', plan.map((p) => `${p.set}:${p.name}(${p.ids?.length ?? 'map'})`).join(' '));
