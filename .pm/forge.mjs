// Temporary: plants one mistake in a contract and runs the Solidity tests on it. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const job = JSON.parse(process.env.PM_JOB);
const all = JSON.parse(readFileSync(`${process.env.PM_DIR}/mistakes.json`, 'utf8'));
mkdirSync(process.env.PM_OUT, { recursive: true });
const out = [];
for (const item of job.items)
  for (const id of [null, ...item.ids]) {
    const m = all.find((x) => x.id === id);
    const src = m && readFileSync(m.file, 'utf8');
    if (m) {
      if (src.split(m.find).length !== 2) throw new Error(`${id}: find occurs ${src.split(m.find).length - 1} times`);
      writeFileSync(
        m.file,
        src.replace(m.find, () => m.repl),
      );
    }
    const r = spawnSync('node', ['scripts/forge-test.mjs'], {
      cwd: 'services/svc-protocol',
      encoding: 'utf8',
      maxBuffer: 1 << 29,
      env: { ...process.env, CI: 'true' },
    });
    if (m) writeFileSync(m.file, src);
    const text = r.stdout + r.stderr;
    const failed = [...new Set([...text.matchAll(/^\[FAIL[^\n]*/gm)].map((x) => x[0].slice(0, 220)))];
    const o = {
      id,
      baseline: !m,
      svc: item.svc,
      set: job.set,
      exit: r.status,
      total: 1,
      caught: m ? r.status !== 0 && failed.length > 0 : undefined,
      again: failed,
      failed: failed.map((n) => ({ file: 'forge', tests: [{ n }] })),
      tail: text.slice(-700),
    };
    out.push(o);
    console.log('PMRESULT ' + JSON.stringify(o));
    writeFileSync(`${process.env.PM_OUT}/results.json`, JSON.stringify(out, null, 1));
  }
